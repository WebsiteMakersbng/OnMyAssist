import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../i18n.js';
import { Car, Star, User } from '../Icons.jsx';

function RatingStars({ rating }) {
  const stars = [0, 1, 2, 3, 4];
  return (
    <span className="favourite-driver-option__stars" aria-hidden="true">
      <span className="favourite-driver-option__stars-row favourite-driver-option__stars-row--base">
        {stars.map((star) => <Star key={star} size={17} />)}
      </span>
      <span className="favourite-driver-option__stars-row favourite-driver-option__stars-row--fill"
        style={{ width: `${Math.min(100, Math.max(0, (rating / 5) * 100))}%` }}>
        {stars.map((star) => <Star key={star} size={17} />)}
      </span>
    </span>
  );
}

export default function FavouriteDriverDialog({ favourites, status, selected, onRetry, onClose, onConfirm }) {
  const [picks, setPicks] = useState(() => new Set(selected));
  const dialog = useRef(null);
  const headingId = useId();

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  return createPortal(
    <dialog ref={dialog} className="dialog public-main favourite-dialog" aria-labelledby={headingId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <h2 id={headingId}>{t('booking.bookFavouriteDriver')}</h2>
      {status === 'loading' && <p role="status">{t('booking.favouriteLoading')}</p>}
      {status === 'error' && (
        <div>
          <p role="alert">{t('booking.favouriteLoadError')}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>{t('common.retry')}</button>
        </div>
      )}
      {status === 'ready' && (favourites.length ? (
        <fieldset className="favourite-drivers">
          <legend>{t('booking.favouriteDrivers')} ({favourites.length})</legend>
          <div className="favourite-driver-list">
            {favourites.map(({ employeeId, displayName, averageRating, ratingCount, tripsCompleted }) => {
              const rating = averageRating == null ? null : Number(averageRating);
              return (
                <label key={employeeId} className="favourite-driver-option">
                  <input type="checkbox" checked={picks.has(employeeId)} onChange={(event) => {
                    const checked = event.target.checked;
                    setPicks((current) => {
                      const next = new Set(current);
                      if (checked) next.add(employeeId);
                      else next.delete(employeeId);
                      return next;
                    });
                  }} />
                  <span className="favourite-driver-option__avatar" aria-hidden="true"><User size={36} /></span>
                  <span className="favourite-driver-option__info">
                    <span className="favourite-driver-option__name-row">
                      <strong>{displayName}</strong>
                      {rating != null && rating >= 4.5 && (
                        <span className="favourite-driver-option__badge"><Star size={12} />{t('booking.topRated')}</span>
                      )}
                    </span>
                    {rating != null && (
                      <span className="favourite-driver-option__rating"
                        aria-label={t('booking.ratedOutOfFive').replace('{rating}', rating.toFixed(1))}>
                        <RatingStars rating={rating} />
                        {rating.toFixed(1)} {t('booking.rating')}
                        {ratingCount > 0 && <span className="favourite-driver-option__count">({ratingCount})</span>}
                      </span>
                    )}
                    {tripsCompleted > 0 && (
                      <span className="favourite-driver-option__trips">
                        <Car size={17} aria-hidden="true" />
                        {t('booking.tripsCompleted').replace('{count}', tripsCompleted)}
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : <p>{t('booking.noSavedDrivers')}</p>)}
      <div className="favourite-dialog__actions">
        <button type="button" className="btn btn--ghost" onClick={onClose}>{t('common.cancel')}</button>
        {status === 'ready' && (
          <button type="button" className="btn" onClick={() => onConfirm(
            favourites.filter(({ employeeId }) => picks.has(employeeId)).map(({ employeeId }) => employeeId)
          )}>{t('booking.confirmFavouriteDrivers')}</button>
        )}
      </div>
    </dialog>,
    document.body
  );
}
