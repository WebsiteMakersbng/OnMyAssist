import { t, useLocale } from '../../i18n.js';
import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import pinImage from 'leaflet/dist/images/marker-icon.png';
import pinImageRetina from 'leaflet/dist/images/marker-icon-2x.png';
import pinShadow from 'leaflet/dist/images/marker-shadow.png';

const HYDERABAD = [17.3850, 78.4867];
const PIN_ZOOM = 17;
const icon = L.icon({
  iconUrl: pinImage,
  iconRetinaUrl: pinImageRetina,
  shadowUrl: pinShadow,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  shadowSize: [41, 41]
});

export default function PickupMap({ token, point, center, onPoint, destination }) {
  useLocale();
  const container = useRef(null);
  const map = useRef(null);
  const marker = useRef(null);
  const initialCenter = useRef(center);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (failed) return;
    let view;
    try {
      view = L.map(container.current, { scrollWheelZoom: false, worldCopyJump: true });
      view.setView(initialCenter.current ?? HYDERABAD, initialCenter.current ? PIN_ZOOM : 11);
      view.on('click', ({ latlng }) => onPoint(latlng.wrap()));
      L.tileLayer(`https://{s}-tiles.locationiq.com/v3/streets/r/{z}/{x}/{y}.png?key=${encodeURIComponent(token)}`, {
        attribution: '<a href="https://locationiq.com/">LocationIQ</a> · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
        maxZoom: 19
      }).on('tileerror', () => setFailed(true)).addTo(view);
      map.current = view;
    } catch {
      view?.remove();
      setFailed(true);
      return;
    }
    return () => {
      map.current = null;
      marker.current = null;
      view.remove();
    };
  }, [failed, onPoint, token]);

  useEffect(() => {
    if (center) map.current?.setView(center, PIN_ZOOM);
  }, [center]);

  useEffect(() => {
    if (!map.current) return;
    if (!point) {
      marker.current?.remove();
      marker.current = null;
    } else if (marker.current) {
      marker.current.setLatLng(point);
    } else {
      const label = t(destination ? 'pickup.destinationMapLabel' : 'pickup.candidatePin');
      marker.current = L.marker(point, { draggable: true, icon, title: label, alt: label })
        .on('dragend', ({ target }) => onPoint(target.getLatLng().wrap()))
        .addTo(map.current);
    }
  }, [point, onPoint, destination]);

  return failed
    ? <p className="alert" role="status">{t('pickup.mapLoadFailed')}</p>
    : (
      <>
        <p className="hint">{t(destination ? 'pickup.destinationMapHint' : 'pickup.mapHint')}</p>
        <div className="pickup-map" ref={container} role="region"
          aria-label={t(destination ? 'pickup.destinationMapLabel' : 'pickup.mapLabel')} />
      </>
    );
}
