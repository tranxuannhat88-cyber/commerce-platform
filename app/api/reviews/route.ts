import { NextRequest, NextResponse } from "next/server";
import { ServerDbManager } from "@/lib/server/db";
import { AuthError, assertActorAccess, requireAuthUser, verifyWriteOrigin } from "@/lib/server/auth-service";
import { GuestIdentityService } from "@/lib/services/guest-identity-service";
import { TransactionReviewService } from "@/lib/services/transaction-review-service";
import { ReviewEligibilityService } from "@/lib/services/review-eligibility-service";
import { ReviewRevealService } from "@/lib/services/review-reveal-service";
import { TransactionReview, ReviewResponse, ReviewReport } from "@/types";

export const dynamic = "force-dynamic";

class ReviewApiError extends Error {
  public readonly code: string;
  public readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function toPublicSafeReview(review: TransactionReview) {
  const safeResponse = review.response
    ? {
        id: review.response.id,
        responder_name: review.response.responder_name,
        comment: review.response.comment,
        created_at: review.response.created_at,
        updated_at: review.response.updated_at,
      }
    : undefined;

  return {
    id: review.id,
    reviewer_name: GuestIdentityService.maskCustomerName(review.reviewer_name || "Khách hàng"),
    ...(review.reviewer_avatar ? { reviewer_avatar: review.reviewer_avatar } : {}),
    reviewer_role: review.reviewer_role,
    overall_rating: review.overall_rating,
    ...(review.accuracy_rating !== undefined ? { accuracy_rating: review.accuracy_rating } : {}),
    ...(review.timeliness_rating !== undefined ? { timeliness_rating: review.timeliness_rating } : {}),
    ...(review.communication_rating !== undefined ? { communication_rating: review.communication_rating } : {}),
    ...(review.quality_rating !== undefined ? { quality_rating: review.quality_rating } : {}),
    ...(review.payment_rating !== undefined ? { payment_rating: review.payment_rating } : {}),
    ...(review.clarity_rating !== undefined ? { clarity_rating: review.clarity_rating } : {}),
    ...(review.cooperation_rating !== undefined ? { cooperation_rating: review.cooperation_rating } : {}),
    comment: review.comment,
    status: review.status,
    ...(safeResponse ? { response: safeResponse } : {}),
    created_at: review.created_at,
    updated_at: review.updated_at,
  };
}

function serializeReviewForRequester(
  review: TransactionReview,
  authUserId: string | undefined,
  verifiedActorId: string | undefined
) {
  if (!authUserId || !verifiedActorId) {
    return toPublicSafeReview(review);
  }

  const isReviewer = Boolean(
    (review.reviewer_actor_id && review.reviewer_actor_id === verifiedActorId) ||
      (review.performed_by_user_id && review.performed_by_user_id === authUserId)
  );
  const isReviewee = Boolean(review.reviewee_actor_id && review.reviewee_actor_id === verifiedActorId);

  if (!isReviewer && !isReviewee) {
    return toPublicSafeReview(review);
  }

  const sanitized: Record<string, unknown> = { ...review };
  if (review.performed_by_user_id && review.performed_by_user_id !== authUserId) {
    delete sanitized.performed_by_user_id;
  }
  if (review.response && review.response.performed_by_user_id && review.response.performed_by_user_id !== authUserId) {
    const { performed_by_user_id: _respUid, ...restResp } = review.response;
    sanitized.response = restResp;
  }
  return sanitized;
}

/**
 * GET /api/reviews?actor_id=...&store_slug=...&current_actor_id=...
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const actorId = searchParams.get("actor_id");
    const storeSlug = searchParams.get("store_slug");
    const requestedCurrentActorId = searchParams.get("current_actor_id") || undefined;
    const transactionId = searchParams.get("transaction_id");

    const auth = await requireAuthUser(req).catch(() => null);
    let verifiedActorId: string | undefined = undefined;
    if (auth?.user && requestedCurrentActorId) {
      try {
        await assertActorAccess(auth.user, requestedCurrentActorId);
        verifiedActorId = requestedCurrentActorId;
      } catch {
        verifiedActorId = undefined;
      }
    } else if (auth?.user) {
      verifiedActorId = auth.user.personal_actor_id || auth.user.id;
    }

    const db = await ServerDbManager.getDbAsync();
    let targetActorId = actorId;
    const targetActorIds = new Set<string>();
    if (targetActorId) targetActorIds.add(targetActorId);
    if (!targetActorId && storeSlug) {
      const cleanSlug = storeSlug.trim().toLowerCase();
      const store = db.stores.find((s) => s.slug?.toLowerCase() === cleanSlug || s.id === storeSlug) || null;
      if (store) {
        targetActorId = store.owner_actor_id || store.id;
        if (store.id) targetActorIds.add(store.id);
        if (store.owner_actor_id) targetActorIds.add(store.owner_actor_id);
        if (store.organization_id) targetActorIds.add(store.organization_id);
      }
    }

    if (transactionId) {
      const all = db.reviews || [];
      const forTx = all.filter((r) => r.transaction_id === transactionId);
      const filtered = forTx
        .filter((r) => {
          if (r.status === "PUBLISHED") return true;
          if (
            r.status === "HIDDEN_PENDING_REVEAL" &&
            auth?.user &&
            ((verifiedActorId && r.reviewer_actor_id === verifiedActorId) ||
              r.performed_by_user_id === auth.user.id)
          ) {
            return true;
          }
          return false;
        })
        .map((r) => serializeReviewForRequester(r, auth?.user?.id, verifiedActorId));
      return NextResponse.json({ success: true, reviews: filtered });
    }

    if (!targetActorId) {
      const allPublished = (db.reviews || [])
        .filter((r) => r.status === "PUBLISHED")
        .map((r) => serializeReviewForRequester(r, auth?.user?.id, verifiedActorId));
      return NextResponse.json({ success: true, reviews: allPublished });
    }

    const allReviews = db.reviews || [];
    const forActor = allReviews.filter(
      (r) =>
        (r.reviewee_actor_id && targetActorIds.has(r.reviewee_actor_id)) ||
        (r.reviewer_actor_id && targetActorIds.has(r.reviewer_actor_id))
    );
    const reviews = ReviewRevealService.sanitizeReviewsForActor(forActor, verifiedActorId).map((r) =>
      serializeReviewForRequester(r, auth?.user?.id, verifiedActorId)
    );
    const stats = TransactionReviewService.calculateActorStats(targetActorId, "PERSONAL", allReviews);
    const responseStats = auth?.user
      ? stats
      : (({ actor_id: _omit, ...rest }) => rest)(stats as unknown as Record<string, unknown>);

    return NextResponse.json({
      success: true,
      ...(auth?.user ? { actor_id: targetActorId } : {}),
      stats: responseStats,
      reviews,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to fetch reviews";
    console.error("Error in GET /api/reviews:", error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

/**
 * POST /api/reviews
 * Body: TransactionReview payload or ReviewReport payload
 */
export async function POST(req: NextRequest) {
  try {
    verifyWriteOrigin(req);
    const auth = await requireAuthUser(req);
    const body = await req.json();
    const { action = "CREATE_REVIEW" } = body;

    if (action === "REPORT_REVIEW") {
      if (!body.review_id) {
        return NextResponse.json({ success: false, error: "Thiếu review_id." }, { status: 400 });
      }
      const reporterActorId = String(body.reporter_actor_id || auth.user.personal_actor_id || auth.user.id);
      await assertActorAccess(auth.user, reporterActorId);

      const savedReport = await ServerDbManager.runTransactionAsync((db) => {
        const exists = (db.reviews || []).some((r) => r.id === body.review_id);
        if (!exists) {
          throw new ReviewApiError("REVIEW_NOT_FOUND", "Không tìm thấy đánh giá", 404);
        }
        const report: ReviewReport = {
          id: `rep-${Date.now()}`,
          review_id: body.review_id,
          reporter_actor_id: reporterActorId,
          reporter_user_id: auth.user.id,
          reason: body.reason || "OTHER",
          description: body.description,
          status: "PENDING",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        if (!db.reviewReports) db.reviewReports = [];
        db.reviewReports.unshift(report);
        return report;
      });
      return NextResponse.json({ success: true, report: savedReport.result });
    }

    const {
      transaction_id,
      order_id,
      order_number,
      reviewer_actor_id,
      reviewer_actor_type = "PERSONAL",
      reviewer_party_type,
      reviewer_guest_identity_id,
      reviewer_name,
      reviewer_avatar,
      reviewee_actor_id,
      reviewee_actor_type = "PERSONAL",
      reviewee_party_type,
      reviewee_guest_identity_id,
      reviewee_name,
      reviewer_role,
      overall_rating,
      accuracy_rating,
      timeliness_rating,
      communication_rating,
      quality_rating,
      payment_rating,
      clarity_rating,
      cooperation_rating,
      comment,
      verification_method,
      invitation_token,
      transaction_completed_at,
    } = body;

    const resolvedReviewerActorId = reviewer_actor_id || auth.user.personal_actor_id || auth.user.id;
    await assertActorAccess(auth.user, resolvedReviewerActorId);

    const hasReviewee = !!reviewee_actor_id || !!reviewee_guest_identity_id;
    if (!transaction_id || !hasReviewee || !reviewer_role) {
      return NextResponse.json(
        { success: false, error: "Thiếu thông tin bắt buộc của giao dịch hoặc người đánh giá." },
        { status: 400 }
      );
    }
    if (reviewer_role !== "BUYER" && reviewer_role !== "SELLER") {
      return NextResponse.json(
        { success: false, code: "INVALID_REVIEWER_ROLE", error: "Vai trò reviewer_role phải là BUYER hoặc SELLER." },
        { status: 400 }
      );
    }

    if (reviewee_actor_id && resolvedReviewerActorId === reviewee_actor_id) {
      return NextResponse.json({ success: false, error: "Không thể tự đánh giá chính mình." }, { status: 400 });
    }

    const review = TransactionReviewService.buildReviewPayload({
      transactionId: transaction_id,
      orderId: order_id,
      orderNumber: order_number,
      reviewerActorId: resolvedReviewerActorId,
      reviewerActorType: reviewer_actor_type,
      reviewerPartyType: reviewer_party_type,
      reviewerGuestIdentityId: reviewer_guest_identity_id,
      reviewerName: reviewer_name || auth.user.full_name || "Khách hàng",
      reviewerAvatar: reviewer_avatar,
      revieweeActorId: reviewee_actor_id,
      revieweeActorType: reviewee_actor_type,
      revieweePartyType: reviewee_party_type,
      revieweeGuestIdentityId: reviewee_guest_identity_id,
      revieweeName: reviewee_name,
      reviewerRole: reviewer_role,
      overallRating: overall_rating,
      accuracyRating: accuracy_rating,
      timelinessRating: timeliness_rating,
      communicationRating: communication_rating,
      qualityRating: quality_rating,
      paymentRating: payment_rating,
      clarityRating: clarity_rating,
      cooperationRating: cooperation_rating,
      comment,
      performedByUserId: auth.user.id,
      verificationMethod: verification_method || "AUTH_SESSION",
      transactionCompletedAt: transaction_completed_at,
    });

    const txResult = await ServerDbManager.runTransactionAsync((db) => {
      const order = (db.orders || []).find(
        (o) =>
          (order_id && o.id === order_id) ||
          (order_number && o.order_number === order_number) ||
          (transaction_id && (o.id === transaction_id || o.order_number === transaction_id))
      );
      const txList = (db as unknown as { transactions?: Array<Record<string, unknown>> }).transactions || [];
      const tx = txList.find(
        (t) => t.id === transaction_id || (order?.id && (t.order_id === order.id || t.id === order.id))
      );

      if (!order && !tx) {
        throw new ReviewApiError(
          "FORBIDDEN_REVIEW_TRANSACTION",
          "Không tìm thấy đơn hàng hoặc giao dịch hợp lệ để đánh giá.",
          403
        );
      }

      const orderRecord = order as unknown as Record<string, unknown> | undefined;
      const isCompleted = Boolean(
        order?.order_status === "COMPLETED" ||
          orderRecord?.payment_status === "PAID" ||
          order?.payment?.payment_status === "PAID" ||
          tx?.status === "COMPLETED" ||
          tx?.is_fully_verified === true
      );
      if (!isCompleted || order?.order_status === "CANCELLED") {
        throw new ReviewApiError("REVIEW_NOT_ELIGIBLE", "Chỉ giao dịch đã hoàn thành mới có thể tạo đánh giá.", 403);
      }

      const completedAtStr =
        (typeof tx?.completed_at === "string" && tx.completed_at) ||
        (typeof orderRecord?.completed_at === "string" && orderRecord.completed_at) ||
        (typeof order?.updated_at === "string" && order.updated_at) ||
        (typeof transaction_completed_at === "string" && transaction_completed_at) ||
        undefined;
      if (completedAtStr) {
        const completedMs = new Date(completedAtStr).getTime();
        if (Number.isFinite(completedMs) && Date.now() - completedMs > 14 * 24 * 60 * 60 * 1000) {
          throw new ReviewApiError("REVIEW_NOT_ELIGIBLE", "Đã quá thời hạn 14 ngày để đánh giá giao dịch này.", 403);
        }
      }

      const store = order?.store_id
        ? (db.stores || []).find((s) => s.id === order.store_id)
        : (db.stores || []).find((s) => s.organization_id === (order?.organization_id || tx?.organization_id));

      const sellerActors = new Set(
        [
          order?.organization_id,
          order?.store_id,
          store?.id,
          store?.owner_actor_id,
          store?.organization_id,
          tx?.organization_id as string | undefined,
          tx?.seller_party_id as string | undefined,
        ].filter((x): x is string => Boolean(x))
      );

      if (reviewer_role === "SELLER") {
        if (!sellerActors.has(resolvedReviewerActorId)) {
          throw new ReviewApiError("FORBIDDEN_REVIEW_PARTY", "Bạn không phải bên bán của giao dịch này.", 403);
        }
        if (reviewee_actor_id) {
          if (sellerActors.has(reviewee_actor_id)) {
            throw new ReviewApiError("FORBIDDEN_REVIEW_PARTY", "Không thể đánh giá chính phía bán.", 403);
          }
          const hasExplicitBuyer = Boolean(
            orderRecord?.claimed_by_actor_id ||
              tx?.buyer_party_id ||
              tx?.claimed_by_actor_id ||
              orderRecord?.buyer_guest_identity_id ||
              tx?.buyer_guest_identity_id
          );
          if (hasExplicitBuyer) {
            const knownBuyerActors = new Set(
              [
                orderRecord?.claimed_by_actor_id as string | undefined,
                tx?.buyer_party_id as string | undefined,
                tx?.claimed_by_actor_id as string | undefined,
                orderRecord?.buyer_guest_identity_id as string | undefined,
                tx?.buyer_guest_identity_id as string | undefined,
                order?.id ? `buyer:${order.id}` : undefined,
              ].filter((x): x is string => Boolean(x))
            );
            if (!knownBuyerActors.has(reviewee_actor_id)) {
              throw new ReviewApiError(
                "FORBIDDEN_REVIEW_PARTY",
                "Đối tượng được đánh giá không khớp bên mua của giao dịch.",
                403
              );
            }
          }
        }
      } else if (reviewer_role === "BUYER") {
        const orderMeta = (order?.metadata || {}) as Record<string, unknown>;
        const rfqId = typeof tx?.request_id === "string" ? tx.request_id : undefined;
        const rfq = rfqId ? (db.requests || []).find((r) => r.id === rfqId) : undefined;
        const rfqRec = rfq as unknown as Record<string, unknown> | undefined;
        const guestId =
          (typeof orderRecord?.buyer_guest_identity_id === "string" && orderRecord.buyer_guest_identity_id) ||
          (typeof tx?.buyer_guest_identity_id === "string" && tx.buyer_guest_identity_id) ||
          undefined;
        const guestIdentity = guestId ? (db.guestIdentities || []).find((g) => g.id === guestId) : undefined;

        const isVerifiedBuyer = Boolean(
          orderRecord?.buyer_user_id === auth.user.id ||
            orderRecord?.claimed_by_actor_id === resolvedReviewerActorId ||
            tx?.buyer_party_id === resolvedReviewerActorId ||
            tx?.claimed_by_actor_id === resolvedReviewerActorId ||
            (typeof orderMeta.created_by_scope_id === "string" &&
              orderMeta.created_by_scope_id.startsWith(`user:${auth.user.id}:`)) ||
            (rfq && (rfq.buyer_user_id === auth.user.id || rfqRec?.buyer_organization_id === resolvedReviewerActorId)) ||
            (guestIdentity && guestIdentity.claimed_by_actor_id === resolvedReviewerActorId)
        );
        if (!isVerifiedBuyer) {
          throw new ReviewApiError("FORBIDDEN_REVIEW_PARTY", "Bạn không phải bên mua của giao dịch này.", 403);
        }
        if (sellerActors.has(resolvedReviewerActorId)) {
          throw new ReviewApiError(
            "SELF_REVIEW_FORBIDDEN",
            "Bạn không thể tự đánh giá cửa hàng của chính mình.",
            403
          );
        }
        if (reviewee_actor_id && !sellerActors.has(reviewee_actor_id)) {
          throw new ReviewApiError("FORBIDDEN_REVIEW_PARTY", "Đối tượng được đánh giá không thuộc bên bán.", 403);
        }
      } else {
        throw new ReviewApiError("INVALID_REVIEWER_ROLE", "Vai trò reviewer_role phải là BUYER hoặc SELLER.", 400);
      }

      if (!db.reviews) db.reviews = [];
      const existingIdx = db.reviews.findIndex(
        (r) =>
          r.id === review.id ||
          (r.transaction_id === review.transaction_id &&
            (review.reviewer_guest_identity_id
              ? r.reviewer_guest_identity_id === review.reviewer_guest_identity_id
              : r.reviewer_actor_id === review.reviewer_actor_id))
      );

      if (existingIdx >= 0) {
        const existing = db.reviews[existingIdx];
        const isOwner =
          (existing.performed_by_user_id && existing.performed_by_user_id === auth.user.id) ||
          (existing.reviewer_actor_id && existing.reviewer_actor_id === resolvedReviewerActorId);
        if (!isOwner || !ReviewEligibilityService.isEditable(existing)) {
          throw new ReviewApiError("FORBIDDEN_REVIEW_UPDATE", "Không thể chỉnh sửa đánh giá này.", 403);
        }
        db.reviews[existingIdx] = {
          ...existing,
          ...review,
          updated_at: new Date().toISOString(),
        };
      } else {
        db.reviews.unshift(review);
      }

      const { updatedReviews } = ReviewRevealService.processDoubleBlindReveal(db.reviews);
      db.reviews = updatedReviews;
      const saved = db.reviews.find((r) => r.id === review.id) || review;

      if (invitation_token && db.reviewInvitations) {
        const inv = db.reviewInvitations.find((i) => i.secure_token_hash === invitation_token || i.id === invitation_token);
        if (inv) {
          inv.status = "USED";
          inv.used_at = new Date().toISOString();
        }
      }

      const updatedStats = reviewee_actor_id
        ? TransactionReviewService.calculateActorStats(reviewee_actor_id, reviewee_actor_type, db.reviews)
        : undefined;

      return {
        review: saved,
        isRevealed: saved.status === "PUBLISHED",
        stats: updatedStats,
      };
    });

    return NextResponse.json({
      success: true,
      review: serializeReviewForRequester(txResult.result.review, auth.user.id, resolvedReviewerActorId),
      isRevealed: txResult.result.isRevealed,
      stats: txResult.result.stats,
    });
  } catch (error: unknown) {
    if (error instanceof AuthError || error instanceof ReviewApiError) {
      return NextResponse.json({ success: false, code: error.code, error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Failed to create review";
    console.error("Error in POST /api/reviews:", error);
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}

/**
 * PUT /api/reviews
 * Handle Official Response or Review Update
 */
export async function PUT(req: NextRequest) {
  try {
    verifyWriteOrigin(req);
    const auth = await requireAuthUser(req);
    const body = await req.json();
    const { action, review_id } = body;

    if (!review_id) {
      return NextResponse.json({ success: false, error: "Thiếu review_id" }, { status: 400 });
    }

    const dbSnapshot = await ServerDbManager.getDbAsync();
    const target = (dbSnapshot.reviews || []).find((r) => r.id === review_id);
    if (!target) {
      return NextResponse.json({ success: false, error: "Không tìm thấy đánh giá" }, { status: 404 });
    }

    if (action === "RESPOND") {
      if (typeof body.comment !== "string" || !body.comment.trim()) {
        return NextResponse.json({ success: false, error: "Nội dung phản hồi không được để trống." }, { status: 400 });
      }
      const responderActorId = String(body.responder_actor_id || target.reviewee_actor_id || "");
      if (!responderActorId) {
        throw new AuthError("FORBIDDEN_ACTOR", "Not authorized to respond to this review", 403);
      }
      await assertActorAccess(auth.user, responderActorId);

      const targetStoreId = (target as unknown as Record<string, unknown>).store_id as string | undefined;
      const store = dbSnapshot.stores.find(
        (s) =>
          s.id === targetStoreId ||
          s.id === target.reviewee_actor_id ||
          s.owner_actor_id === target.reviewee_actor_id
      );
      const allowedTargets = new Set(
        [target.reviewee_actor_id, targetStoreId, store?.id, store?.owner_actor_id, store?.organization_id].filter(
          Boolean
        )
      );
      if (!allowedTargets.has(responderActorId)) {
        throw new AuthError("FORBIDDEN_ACTOR", "Not authorized to respond to this review", 403);
      }
      if (target.order_id || target.transaction_id) {
        const linkedOrder = (dbSnapshot.orders || []).find(
          (o) =>
            (target.order_id && o.id === target.order_id) ||
            (target.transaction_id && (o.id === target.transaction_id || o.order_number === target.transaction_id))
        );
        const txList = (dbSnapshot as unknown as { transactions?: Array<Record<string, unknown>> }).transactions || [];
        const linkedTx = txList.find(
          (t) => t.id === target.transaction_id || (linkedOrder?.id && t.order_id === linkedOrder.id)
        );
        if (!linkedOrder && !linkedTx && !store) {
          throw new ReviewApiError("FORBIDDEN_REVIEW_TRANSACTION", "Đánh giá không gắn với giao dịch hợp lệ.", 403);
        }
      }

      const responsePayload: ReviewResponse = {
        id: `res-${Date.now()}`,
        review_id,
        responder_actor_id: responderActorId,
        responder_name: body.responder_name || store?.store_name || auth.user.full_name || "Người bán",
        comment: body.comment,
        performed_by_user_id: auth.user.id,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const { result: updated } = await ServerDbManager.runTransactionAsync((db) => {
        if (!db.reviews) db.reviews = [];
        const idx = db.reviews.findIndex((r) => r.id === review_id);
        if (idx < 0) return null;
        db.reviews[idx] = {
          ...db.reviews[idx],
          response: responsePayload,
          updated_at: new Date().toISOString(),
        };
        return db.reviews[idx];
      });

      if (!updated) {
        return NextResponse.json({ success: false, error: "Không tìm thấy đánh giá" }, { status: 404 });
      }
      return NextResponse.json({
        success: true,
        review: serializeReviewForRequester(updated, auth.user.id, responderActorId),
      });
    }

    if (action === "UPDATE") {
      if (target.reviewer_actor_id) {
        await assertActorAccess(auth.user, target.reviewer_actor_id);
      } else if (!target.performed_by_user_id || target.performed_by_user_id !== auth.user.id) {
        throw new AuthError("FORBIDDEN_ACTOR", "Not authorized to edit this review", 403);
      }

      if (!ReviewEligibilityService.isEditable(target)) {
        return NextResponse.json(
          { success: false, error: "Thời gian chỉnh sửa 24 giờ của đánh giá đã kết thúc." },
          { status: 403 }
        );
      }

      const { result: updated } = await ServerDbManager.runTransactionAsync((db) => {
        if (!db.reviews) db.reviews = [];
        const idx = db.reviews.findIndex((r) => r.id === review_id);
        if (idx < 0) return null;
        const current = db.reviews[idx];
        db.reviews[idx] = {
          ...current,
          overall_rating: body.overall_rating
            ? TransactionReviewService.validateRating(body.overall_rating, true)!
            : current.overall_rating,
          comment: body.comment !== undefined ? TransactionReviewService.sanitizeComment(body.comment) : current.comment,
          updated_at: new Date().toISOString(),
        };
        const { updatedReviews } = ReviewRevealService.processDoubleBlindReveal(db.reviews);
        db.reviews = updatedReviews;
        return db.reviews.find((r) => r.id === review_id) || db.reviews[idx];
      });

      if (!updated) {
        return NextResponse.json({ success: false, error: "Không tìm thấy đánh giá" }, { status: 404 });
      }
      const updateActorId = target.reviewer_actor_id || auth.user.personal_actor_id || auth.user.id;
      return NextResponse.json({
        success: true,
        review: serializeReviewForRequester(updated, auth.user.id, updateActorId),
      });
    }

    return NextResponse.json({ success: false, error: "Hành động không hợp lệ" }, { status: 400 });
  } catch (error: unknown) {
    if (error instanceof AuthError || error instanceof ReviewApiError) {
      return NextResponse.json({ success: false, code: error.code, error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Failed to update review";
    console.error("Error in PUT /api/reviews:", error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
