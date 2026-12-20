import { useEffect, useRef } from 'react';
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

  useEffect(() => {
    if (!location) return;
    let cancelled = false;
    const container = containerRef.current;
    if (!container) return;

    mapplsReady()
      .then(() => {
        if (cancelled || mapRef.current) return;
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
      })
      .catch((err) => console.error(err));

    return () => {
      cancelled = true;
      removeMap(mapRef.current);
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location?.lat, location?.lng, location?.errorRadiusMeters]);

  if (!location) {
    return (
      <p className="text-sm text-slate-500">
        Estimated location unavailable{reason ? `: ${reason}` : ''}.
      </p>
    );
  }

  const radius = Math.round(location.errorRadiusMeters);
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium">
        Estimated location (±{radius} m)
        <span className="ml-2 text-xs font-normal text-slate-500">
          from {location.droneId} at {Math.round(location.droneAltitudeMeters)} m, flat-ground estimate
        </span>
      </p>
      <div
        ref={containerRef}
        className="h-48 w-full rounded-lg border border-slate-200 overflow-hidden"
        aria-label="Alert estimated location map"
      />
    </div>
  );
}
