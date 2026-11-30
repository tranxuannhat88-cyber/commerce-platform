export interface SafeGeoResult {
  lat: number;
  lng: number;
}

/**
 * Wrapper around navigator.geolocation.getCurrentPosition that uses ZERO local
 * closure variables inside the browser callbacks. Some VPN browser extensions
 * (e.g., ExpressVPN location-spoofing.js) intercept getCurrentPosition and
 * re-evaluate callbacks via eval(cb.toString()), which throws ReferenceError
 * if the callback closes over React state setters like setGpsCoords.
 */
export function getSafeCurrentPosition(
  options: PositionOptions = { enableHighAccuracy: false, timeout: 10000 }
): Promise<SafeGeoResult> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("GEOLOCATION_UNSUPPORTED"));
      return;
    }

    let settled = false;
    const timeoutMs = typeof options.timeout === "number" ? options.timeout + 1500 : 12000;
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error("GEOLOCATION_TIMEOUT"));
    }, timeoutMs);

    const onSuccessEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ lat?: number; lng?: number }>).detail;
      if (typeof detail?.lat === "number" && typeof detail?.lng === "number") {
        cleanup();
        resolve({
          lat: Number(detail.lat.toFixed(6)),
          lng: Number(detail.lng.toFixed(6)),
        });
      }
    };

    const onErrorEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ message?: string }>).detail;
      cleanup();
      reject(new Error(detail?.message || "GEOLOCATION_ERROR"));
    };

    const cleanup = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener("hinex:geo:ok", onSuccessEvent);
      window.removeEventListener("hinex:geo:err", onErrorEvent);
    };

    window.addEventListener("hinex:geo:ok", onSuccessEvent);
    window.addEventListener("hinex:geo:err", onErrorEvent);

    try {
      navigator.geolocation.getCurrentPosition(
        function (pos) {
          window.dispatchEvent(
            new CustomEvent("hinex:geo:ok", {
              detail: {
                lat: pos && pos.coords ? pos.coords.latitude : undefined,
                lng: pos && pos.coords ? pos.coords.longitude : undefined,
              },
            })
          );
        },
        function (err) {
          window.dispatchEvent(
            new CustomEvent("hinex:geo:err", {
              detail: { message: err && err.message ? err.message : "GEOLOCATION_ERROR" },
            })
          );
        },
        options
      );
    } catch (err) {
      cleanup();
      reject(err instanceof Error ? err : new Error("GEOLOCATION_ERROR"));
    }
  });
}
