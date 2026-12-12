import { t, useLocale } from '../../i18n.js';
import { useEffect, useRef, useState } from 'react';
import Cropper from 'react-easy-crop';
import { VEHICLE_LABELS } from '../../driverBooking.js';
import VehicleThumbnail from '../../components/booking/VehicleThumbnail.jsx';

let nextKey = 0;

async function validOriginal(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) return false;
  const bytes = await file.arrayBuffer();
  const view = new DataView(bytes);
  if (view.byteLength < 12) return false;
  if (file.type === 'image/jpeg') return view.getUint16(0) === 0xffd8;
  if (file.type === 'image/png' ? view.getUint32(0) !== 0x89504e47 :
    view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57454250) return false;

  const png = file.type === 'image/png';
  for (let offset = png ? 8 : 12; offset + (png ? 12 : 8) <= bytes.byteLength;) {
    const type = view.getUint32(png ? offset + 4 : offset);
    if (type === (png ? 0x6163544c : 0x414e494d)) return false;
    const size = view.getUint32(png ? offset : offset + 4, !png);
    offset += png ? size + 12 : size + 8 + size % 2;
  }
  return true;
}

function CropDialog({ source, onCancel, onApply }) {
  useLocale();
  const dialog = useRef(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [pixels, setPixels] = useState(null);
  const [preview, setPreview] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const image = useRef(null);

  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal();
    const decoded = new Image();
    let active = true;
    decoded.src = source;
    decoded.decode().then(() => {
      if (!active) return;
      if (decoded.naturalWidth * decoded.naturalHeight > 24_000_000) {
        setError(t('vehicleEditor.imageTooLarge'));
        return;
      }
      image.current = decoded;
      setReady(true);
    }).catch(() => {
      if (active) setError(t('vehicleEditor.imageOpenFailed'));
    });
    return () => { active = false; };
  }, [source]);

  useEffect(() => {
    if (!pixels || !ready) return;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    try {
      const context = canvas.getContext('2d');
      context.drawImage(image.current, pixels.x, pixels.y, pixels.width, pixels.height, 0, 0, 256, 256);
      setPreview(canvas.toDataURL('image/png'));
    } catch {
      setError(t('vehicleEditor.cropFailed'));
    }
  }, [pixels, ready]);

  return (
    <dialog className="dialog vehicle-crop" ref={dialog} aria-labelledby="vehicle-crop-title"
      onCancel={(event) => { event.preventDefault(); onCancel(); }}>
      <h3 id="vehicle-crop-title">{t('vehicleEditor.cropTitle')}</h3>
      {error && <p className="field__error" role="alert">{error}</p>}
      {!ready && !error && <p role="status">{t('vehicleEditor.openingImage')}</p>}
      {ready && <>
        <p className="hint">{t('vehicleEditor.cropHint')}</p>
        <div className="vehicle-crop__viewport">
          <Cropper image={source} crop={crop} zoom={zoom} aspect={1} onCropChange={setCrop}
            onZoomChange={setZoom} onCropAreaChange={(_, area) => setPixels(area)}
            cropperProps={{ role: 'group', 'aria-label': t('vehicleEditor.squareCropLabel') }} />
        </div>
        <label>{t('vehicleEditor.zoomWord')} <input type="range" min="1" max="3" step="0.01" value={zoom} onChange={(event) => setZoom(Number(event.target.value))} /></label>
        <div className="vehicle-row">{t('vehicleEditor.previewWord')} <VehicleThumbnail src={preview} /></div>
      </>}
      <div className="vehicle-row">
        <button type="button" className="btn btn--small" disabled={!preview || Boolean(error)} onClick={() => onApply(preview.split(',')[1])}>{t('vehicleEditor.useCrop')}</button>
        <button type="button" className="btn btn--ghost btn--small" onClick={onCancel}>{t('common.cancel')}</button>
      </div>
    </dialog>
  );
}

function ChoiceImage({ choice, token }) {
  useLocale();
  const [saved, setSaved] = useState(null);
  const url = choice.image === undefined ? choice.imageUrl : null;
  const secured = url?.startsWith('/api/');
  useEffect(() => {
    if (!secured) return;
    const controller = new AbortController();
    let objectUrl;
    fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      .then((response) => response.ok ? response.blob() : null)
      .then((blob) => {
        if (!blob || controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setSaved({ url, objectUrl });
      }).catch(() => {});
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, secured, token]);
  const src = choice.image ? `data:image/png;base64,${choice.image}`
    : secured ? (saved?.url === url ? saved.objectUrl : null) : url;
  return <VehicleThumbnail src={src} />;
}

export function ChoiceImageEditor({ choice, token, onChange, name, error: saveError }) {
  useLocale();
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  const fileInput = useRef(null);
  const opened = useRef(0);
  const uploaded = choice.image || (choice.image === undefined && choice.imageUrl?.startsWith('/api/'));

  useEffect(() => () => { if (source) URL.revokeObjectURL(source); }, [source]);
  useEffect(() => () => { opened.current += 1; }, []);

  function closeCrop() {
    setSource('');
    fileInput.current?.focus();
  }

  async function openFile(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const attempt = ++opened.current;
    setError('');
    const valid = await validOriginal(file).catch(() => false);
    if (attempt !== opened.current) return;
    if (valid) setSource(URL.createObjectURL(file));
    else setError(t('vehicleEditor.imageTypeHint'));
  }

  return (
    <>
      <div className="vehicle-row">
        <ChoiceImage choice={choice} token={token} />
        <label>
          {choice.image || (choice.image === undefined && choice.imageUrl) ? t('vehicleEditor.replaceImage') : t('vehicleEditor.addImage')}
          <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" onChange={openFile}
            aria-label={name} />
        </label>
        {uploaded && (
          <button type="button" className="text-link" onClick={() => onChange({ image: null })}>{t('vehicleEditor.removeImage')}</button>
        )}
      </div>
      {(error || saveError) && <p className="field__error" role="alert">{error || saveError}</p>}
      {source && <CropDialog source={source} onCancel={closeCrop} onApply={(image) => { onChange({ image }); closeCrop(); }} />}
    </>
  );
}

function VehicleChoice({ choice, title, index, length, errors, token, onChange, move, remove }) {
  useLocale();
  const name = choice.label || `${title.toLowerCase()} ${index + 1}`;
  return (
    <div className="vehicle-option">
      <div className="vehicle-row">
        <label className="field">
          {t('profile.nameLabel')}
          <input required value={choice.label} onChange={(event) => onChange({ label: event.target.value })}
            aria-invalid={Boolean(errors.label)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={choice.visible} onChange={(event) => onChange({ visible: event.target.checked })} />
          {t('driverEditor.visibleWord')}
        </label>
        <button type="button" className="icon-btn" disabled={index === 0} onClick={() => move(-1)} aria-label={`${t('driverEditor.moveWord')} ${name} ${t('driverEditor.upWord')}`}>↑</button>
        <button type="button" className="icon-btn" disabled={index === length - 1} onClick={() => move(1)} aria-label={`${t('driverEditor.moveWord')} ${name} ${t('driverEditor.downWord')}`}>↓</button>
        <button type="button" className="icon-btn icon-btn--danger" aria-label={`${t('common.delete')} ${name}`}
          onClick={() => { if (window.confirm(`${t('common.delete')} ${name} ${t('vehicleEditor.deleteConfirmTail')}`)) remove(); }}>✕</button>
      </div>
      <ChoiceImageEditor choice={choice} token={token} onChange={onChange} error={errors.image} />
      {[errors.id, errors.label, errors.visible].filter(Boolean).map((message) => <p key={message} className="field__error" role="alert">{message}</p>)}
    </div>
  );
}

export default function VehicleOptionsEditor({ options, errors, token, onChange }) {
  useLocale();
  return Object.entries(VEHICLE_LABELS).map(([key, label]) => {
    const group = key === 'carType' ? 'carTypes' : 'transmissions';
    const choices = options[group];
    const path = `driverBookingSettings.vehicleOptions.${group}`;
    const change = (list) => onChange({ ...options, [group]: list });
    return (
      <fieldset key={group} className="builder">
        <legend>{label}</legend>
        {errors[path] && <p className="field__error" role="alert">{errors[path]}</p>}
        {choices.map((choice, index) => (
          <VehicleChoice key={choice.id ?? choice.draftKey} choice={choice} title={label} index={index}
            length={choices.length} token={token}
            errors={Object.fromEntries(['id', 'label', 'visible', 'image'].map((field) => [field, errors[`${path}.${index}.${field}`]]))}
            onChange={(patch) => change(choices.map((item, at) => at === index ? { ...item, ...patch } : item))}
            move={(offset) => {
              const next = [...choices];
              [next[index], next[index + offset]] = [next[index + offset], next[index]];
              change(next);
            }}
            remove={() => change(choices.filter((_, at) => at !== index))} />
        ))}
        <button type="button" className="btn btn--ghost btn--small"
          onClick={() => change([...choices, { draftKey: ++nextKey, label: '', visible: true }])}>
          Add {label.toLowerCase()}
        </button>
      </fieldset>
    );
  });
}
