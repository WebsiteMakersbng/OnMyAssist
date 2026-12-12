import { t } from '../i18n.js';
import { api } from '../api.js';

let scriptLoad;
let checkoutOpen = false;

function loadCheckout() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  if (!scriptLoad) {
    scriptLoad = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      function fail() {
        window.clearTimeout(timeout);
        script.remove();
        reject(new Error(t('checkout.notLoaded')));
      }
      const timeout = window.setTimeout(fail, 10_000);
      script.onload = () => {
        if (!window.Razorpay) return fail();
        window.clearTimeout(timeout);
        resolve(window.Razorpay);
      };
      script.onerror = fail;
      document.head.appendChild(script);
    }).catch((error) => {
      scriptLoad = null;
      throw error;
    });
  }
  return scriptLoad;
}

export async function startCheckout(id, token, onStatus, isActive) {
  if (checkoutOpen) throw new Error(t('checkout.alreadyOpen'));
  checkoutOpen = true;
  try {
    const Checkout = await loadCheckout();
    if (!isActive()) return null;
    const state = await api(`/customer/requests/${id}/payment/checkout`, { method: 'POST', token });
    onStatus(state);
    if (!state.retryAvailable || !state.orderId || !isActive()) return null;
    // The server is the source of truth for which key to use (AUD-020):
    // it returns test keys normally and live keys only when the owner has
    // enabled live payments. Accept whichever well-formed key it sends.
    if (!/^rzp_(test|live)_[a-zA-Z0-9]+$/.test(state.keyId ?? '')) throw new Error(t('checkout.unavailable'));
    return await new Promise((resolve, reject) => {
      let settled = false;
      function finish(result) {
        if (settled) return;
        settled = true;
        resolve(result);
      }
      try {
        const overlay = new Checkout({
          key: state.keyId,
          order_id: state.orderId,
          amount: state.amountPaise,
          currency: state.currency,
          name: 'OnMyAssist',
          description: t('checkout.description'),
          retry: { enabled: false },
          handler: ({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) =>
            finish({ confirmation: { razorpay_order_id, razorpay_payment_id, razorpay_signature } }),
          modal: { ondismiss: () => finish({}) }
        });
        overlay.on('payment.failed', () => {
          finish({ failed: true });
          overlay.close?.();
        });
        overlay.open();
      } catch {
        reject(new Error(t('checkout.couldNotOpen')));
      }
    });
  } finally {
    checkoutOpen = false;
  }
}
