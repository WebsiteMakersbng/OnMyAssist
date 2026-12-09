import { spawnSync } from 'node:child_process';
import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const database = 'onmyassist_checkout_demo';
const host = process.env.DB_HOST ?? '127.0.0.1';
if (process.env.NODE_ENV === 'production' || process.env.DB_NAME !== database ||
    !['localhost', '127.0.0.1', '::1'].includes(host)) {
  throw new Error(`Use DB_NAME=${database} and a local database host for the checkout demo.`);
}

const url = 'http://127.0.0.1:4498';
Object.assign(process.env, {
  DB_HOST: host,
  CORS_ORIGIN: url,
  DRIVER_ASSIST_STRUCTURED_BOOKING: 'true',
  DRIVER_ASSIST_CHECKOUT: 'sandbox',
  RAZORPAY_TEST_KEY_ID: ''
});

await access(new URL('../../client/dist/index.html', import.meta.url));
const setup = spawnSync(process.execPath, [fileURLToPath(new URL('./setup.js', import.meta.url))], { stdio: 'inherit' });
if (setup.error) throw setup.error;
if (setup.status !== 0) throw new Error('Could not set up the checkout demo database.');

const { pool } = await import('../src/db.js');
const { driverBookingSettingsFromRow } = await import('../src/driver-booking.js');
const { serviceFromRow, quoteBooking } = await import('../src/services.js');
const { checkBooking, inTransaction } = await import('../src/requests.js');
const { createApp } = await import('../src/app.js');

const samples = [
  ['Banjara Hills', 'GVK One Mall', 'KBR Park', 2, 'sedan', 'automatic', 'new', 'offline', 'offline_due'],
  ['Madhapur', 'HITEC City Metro', 'Durgam Cheruvu', 3, 'hatchback', 'manual', 'completed', 'offline', 'offline_due'],
  ['Gachibowli', 'DLF Cyber City', 'Sarath City Capital Mall', 2, 'suv', 'automatic', 'new', 'online', 'online_pending'],
  ['Jubilee Hills', 'Road No. 36', 'Shilparamam', 4, 'sedan', 'automatic', 'new', 'online', 'paid'],
  ['Secunderabad', 'Secunderabad Junction', 'Hussain Sagar', 3, 'sedan', 'manual', 'cancelled', 'online', 'refunded']
];

await inTransaction(async (db) => {
  const [[row]] = await db.query("SELECT * FROM services WHERE slug = 'driver-assist' FOR UPDATE");
  if (!row.driver_booking_settings) {
    const { vehicleOptions, revision, ...settings } = driverBookingSettingsFromRow(row, true);
    const descriptions = ['Within Hyderabad.', 'A short trip outside Hyderabad.', 'A longer trip outside Hyderabad.'];
    for (const [index, choice] of settings.tripArea.choices.entries()) {
      Object.assign(choice, { description: descriptions[index], ratePerKmPaise: 1000 * (index + 1) });
    }
    row.driver_booking_settings = JSON.stringify(settings);
    await db.execute('UPDATE services SET driver_booking_settings = ? WHERE id = ?', [row.driver_booking_settings, row.id]);
  }
  const service = serviceFromRow(row);
  if (!service.checkout) throw new Error('Driver Assist settings in the demo database do not support structured checkout.');
  const [[booker]] = await db.query("SELECT id, display_name FROM users WHERE username = 'customer'");
  const [[admin]] = await db.query("SELECT id FROM users WHERE username = 'admin'");
  const [areas] = await db.query('SELECT id, name FROM areas');

  for (const [index, sample] of samples.entries()) {
    const [area, pickupAddress, destination, quantity, carTypeId, transmissionId, status, method, paymentStatus] = sample;
    const submissionId = `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
    const [[existing]] = await db.execute(
      'SELECT id FROM service_requests WHERE customer_id = ? AND submission_uuid = ?', [booker.id, submissionId]
    );
    if (existing) continue;
    const { quote } = quoteBooking(service, quantity);
    const checked = await checkBooking({
      serviceId: service.id, areaId: areas.find(({ name }) => name === area).id, quantity,
      quote, answers: { contact_phone: '9000000000' }, paymentMethod: 'offline',
      pricingVersion: service.checkout.pricingVersion, checkoutTerms: service.checkout.terms,
      driverBooking: {
        revision: service.driverBookingSettings.revision,
        choices: { timing: 'pickup_now', tripType: 'one_way', rider: 'for_me', tripArea: 'in_city', driverPreference: 'on_demand' },
        trip: { pickupAddress, destination }
      },
      vehicle: { revision: service.driverVehicleOptions.revision, reviewedRateAmount: service.rateAmount, carTypeId, transmissionId }
    }, { db, booker });
    if (checked.failure) throw new Error(JSON.stringify(checked.failure.body));

    const [result] = await db.execute(
      `INSERT INTO service_requests
        (service_id, customer_id, service_name, price_amount, duration_minutes, quote, answers, area_id,
         driver_booking_snapshot, status, payment_method, payment_status, submission_uuid, payment_deadline)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
         IF(? = 'online_pending', UTC_TIMESTAMP() + INTERVAL 30 MINUTE, NULL))`,
      [service.id, booker.id, service.name, quote.priceAmount, quote.durationMinutes, JSON.stringify(quote),
        JSON.stringify(checked.values), checked.areaId, JSON.stringify(checked.driverBookingSnapshot),
        status, method, paymentStatus, submissionId, paymentStatus]
    );
    if (paymentStatus !== 'paid' && paymentStatus !== 'refunded') continue;

    const paymentId = `pay_demo${index}`;
    const refundId = paymentStatus === 'refunded' ? `rfnd_demo${index}` : null;
    await db.execute(
      `INSERT INTO driver_payment_attempts
        (payment_id, request_id, amount_paise, currency, status, provider_created_at, capture_verified_at)
        VALUES (?, ?, ?, 'INR', ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
      [paymentId, result.insertId, quote.priceAmount * 100, refundId ? 'refunded' : 'captured']
    );
    await db.execute(
      `UPDATE service_requests
       SET provider_order_id = ?, captured_payment_id = ?, provider_refund_id = ?, provider_refund_status = ?,
           provider_refund_amount_paise = ?, payment_staff_action = ?, payment_staff_user_id = ?,
           payment_staff_reference = ?, payment_staff_at = IF(? IS NULL, NULL, UTC_TIMESTAMP())
       WHERE id = ?`,
      [`order_demo${index}`, paymentId, refundId, refundId ? 'processed' : null,
        refundId ? quote.priceAmount * 100 : null, refundId ? 'refund' : null, refundId ? admin.id : null,
        refundId, refundId, result.insertId]
    );
  }
});

const app = createApp();
app.listen(4498, '127.0.0.1', () => console.log(`Driver Assist checkout demo at ${url}`));
