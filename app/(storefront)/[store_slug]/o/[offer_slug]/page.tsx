import { Metadata } from "next";
import { StorefrontDataResolver } from "@/lib/server/storefront-data-resolver";
import { OfferPageClient } from "@/components/storefront/offer-page-client";
import { OfferSocialMetadataService } from "@/lib/storefront/offer-social-metadata-service";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{
    store_slug: string;
    offer_slug: string;
  }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { store_slug, offer_slug } = await params;
  const resolved = await StorefrontDataResolver.resolvePublicOffer(offer_slug, store_slug);

  return OfferSocialMetadataService.buildOfferMetadata({
    storeSlug: store_slug,
    offerSlug: offer_slug,
    offer: resolved?.offer || null,
    store: resolved?.store || null,
    canonicalPath: `/${store_slug}/o/${offer_slug}`,
  });
}

export default async function DirectOfferPage({ params }: Props) {
  const { store_slug, offer_slug } = await params;
  const resolved = await StorefrontDataResolver.resolvePublicOffer(offer_slug, store_slug);

  return <OfferPageClient storeSlug={store_slug} offerSlug={offer_slug} initialData={resolved} />;
}
