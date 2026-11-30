import { Metadata } from "next";
import { redirect } from "next/navigation";
import { StorefrontDataResolver } from "@/lib/server/storefront-data-resolver";
import { ShortOfferRedirectClient } from "./client-redirect";
import { OfferSocialMetadataService } from "@/lib/storefront/offer-social-metadata-service";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{
    offer_slug: string;
  }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { offer_slug } = await params;
  const resolved = await StorefrontDataResolver.resolvePublicOffer(offer_slug);

  return OfferSocialMetadataService.buildOfferMetadata({
    storeSlug: resolved?.offer?.store_slug || resolved?.store?.slug || "auto",
    offerSlug: offer_slug,
    offer: resolved?.offer || null,
    store: resolved?.store || null,
    canonicalPath: `/o/${offer_slug}`,
  });
}

export default async function ShortOfferRedirectPage({ params }: Props) {
  const { offer_slug } = await params;
  const resolved = await StorefrontDataResolver.resolvePublicOffer(offer_slug);
  if (resolved?.offer) {
    const targetStoreSlug = resolved.offer.store_slug || resolved.store?.slug || "auto";
    redirect(`/${targetStoreSlug}/o/${resolved.offer.slug}`);
  }

  return <ShortOfferRedirectClient offerSlug={offer_slug} />;
}
