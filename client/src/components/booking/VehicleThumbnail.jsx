import { useState } from 'react';

function ThumbnailImage({ src, icon }) {
  const [failed, setFailed] = useState(false);
  return failed ? null : <img src={src} alt="" width="48" height="48" className={icon ? 'vehicle-thumbnail__icon' : undefined}
    onError={() => setFailed(true)} />;
}

export default function VehicleThumbnail({ src, fallback }) {
  const shown = src || fallback;
  return <span className="vehicle-thumbnail">{shown && <ThumbnailImage key={shown} src={shown} icon={!src} />}</span>;
}
