import { useEffect, useRef, useState } from 'react';
import { mapContainerId, mapplsReady, removeMap } from '../../../lib/mapplsLoader';
import type { AlertLocation } from '../../../lib/types';

/** Zoom that fits the error circle inside a ~240 px wide map. */
function zoomFor(radiusMeters: number): number {
  const metresPerPixelNeeded = (radiusMeters * 3) / 240;
  const z = Math.log2((156543.03 * Math.cos((26.9 * Math.PI) / 180)) / Math.max(metresPerPixelNeeded, 0.05));
  return Math.max(15, Math.min(20, Math.floor(z)));
}

interface Props {
  location?: AlertLocation | null;
  reason?: string;
}

/** Small Mappls map showing the estimated location of a Match Alert with an error-radius circle. */
export function AlertLocationMap({ location, reason }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<unknown>(null);
  const [mapError, setMapError] = useState<string | null>(null);

  useEffect(() => {
    if (!location) return;
    let cancelled = false;
    const container = containerRef.current;
    if (!container) return;

    mapplsReady()
      .then(() => {
        if (cancelled || mapRef.current) return;
        try {
          const { mappls } = window;

          const map = new mappls.Map(mapContainerId(container), {
            center: { lat: location.lat, lng: location.lng },
            zoom: zoomFor(location.errorRadiusMeters),
            zoomControl: false,
            scrollWheelZoom: false,
            location: false,
          });
          mapRef.current = map;

          // Overlays can only be added once the map style has loaded.
          map.addListener('load', () => {
            if (cancelled) return;
            // Red pin at estimated location
            new mappls.Marker({
              map,
              position: { lat: location.lat, lng: location.lng },
              popupHtml: `<span style="font-size:11px">Drone ${location.droneId}<br/>Alt ${Math.round(location.droneAltitudeMeters)} m</span>`,
            });

            // Error-radius circle
            new mappls.Circle({
              map,
              center: { lat: location.lat, lng: location.lng },
              radius: location.errorRadiusMeters,
              strokeColor: '#dc2626',
              strokeOpacity: 0.8,
              strokeWeight: 1.5,
              fillColor: '#ef4444',
              fillOpacity: 0.15,
            });
          });
        } catch (err) {
          mapRef.current = null;
          setMapError(err instanceof Error ? err.message : 'the map could not start');
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setMapError(err instanceof Error ? err.message : 'the map SDK did not load');
      });

    return () => {
      cancelled = true;
      removeMap(mapRef.current);
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location?.lat, location?.lng, location?.errorRadiusMeters]);

  if (!location) {
    return (
      <p className="rounded-xl border border-line bg-paper px-3 py-2 text-[12px] text-muted">
        Estimated location unavailable{reason ? `: ${reason}` : ''}.
      </p>
    );
  }

  const radius = Math.round(location.errorRadiusMeters);
  return (
    <div className="space-y-1.5">
      <p className="text-[12.5px] font-semibold text-ink">
        Estimated location ±{radius} m
        <span className="ml-1.5 font-normal text-muted">
          from {location.droneId} at {Math.round(location.droneAltitudeMeters)} m
        </span>
      </p>
      <div className="relative">
        <div
          ref={containerRef}
          className="h-44 w-full overflow-hidden rounded-xl border border-line"
          aria-label="Alert estimated location map"
        />
        {mapError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 rounded-xl bg-paper/95 p-4 text-center">
            <span className="text-xl">🗺️</span>
            <p className="text-[12px] font-medium text-ink">The map could not start</p>
            <p className="text-[11px] text-muted">The coordinates are still in the alert details.</p>
          </div>
        )}
      </div>
    </div>
  );
}
