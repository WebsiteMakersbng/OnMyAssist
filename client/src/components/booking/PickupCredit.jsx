import { t, useLocale } from '../../i18n.js';
export default function PickupCredit() {
  useLocale();
  return (
    <span className="hint pickup-credit">
      <a className="text-link" href="https://locationiq.com/" target="_blank" rel="noreferrer">{t('pickup.searchByLocationIQ')}</a>
      {' · '}
      <a className="text-link" href="https://locationiq.com/attribution" target="_blank" rel="noreferrer">{t('pickup.dataSources')}</a>
    </span>
  );
}
