import { Link } from 'react-router-dom';

const sampleDetails = {
  business: 'OnMyAssist Demo Services',
  website: 'onmyassist.example',
  email: 'support@onmyassist.example',
  refundTimeline: '5 to 7 business days'
};

const policies = {
  privacy: {
    title: 'Privacy policy',
    sections: [
      ['Information used for bookings', 'OnMyAssist uses your account and contact details, pickup and trip information, and booking history to coordinate your service. When you book for someone else, you can provide their contact details so the coordinator and assigned driver can reach them. Saved contacts are optional.'],
      ['During a trip', 'An assigned driver can share their location while a trip is active. OnMyAssist uses booking updates, contact details, and trip verification codes to keep the rider, driver, and coordinator informed.'],
      ['Payments and service providers', 'If you pay online, Razorpay handles checkout. OnMyAssist keeps booking and payment references and status to reconcile payments and refunds. Map and notification providers help deliver their respective features when enabled.'],
      ['Your account', 'You can update your profile, manage saved contacts and notification preferences, or request account closure from your dashboard. Contact OnMyAssist for questions about your information.']
    ]
  },
  terms: {
    title: 'Terms of service',
    sections: [
      ['Driver Assist bookings', 'Driver Assist arranges a driver for your vehicle. Provide accurate trip, vehicle, pickup, and rider details. If you book for another person, make sure they expect the booking and can be contacted about it.'],
      ['Booking confirmation and pricing', 'Review the trip details and pricing before you send your booking. A booking request is subject to driver availability. If the Review step shows a separate distance rate, the coordinator confirms the billable distance and final charge.'],
      ['Managing your booking', 'Use your dashboard to see the booking status and the actions available for it. Keep your account credentials and verification codes private. Contact OnMyAssist if you need to change a booking and the dashboard no longer offers that action.']
    ]
  },
  refunds: {
    title: 'Cancellation and refunds',
    sections: [
      ['Cancel a booking', 'Open the booking in your dashboard and use Cancel if it is available. Contact OnMyAssist with your booking reference if you need help.'],
      ['Online payments', `A cancelled booking with a captured online payment is due a full refund. The same applies if a payment is captured for a booking that has already closed. You can check the refund status on the booking. The sample processing timeline is ${sampleDetails.refundTimeline} from refund initiation.`],
      ['Pay later bookings', 'If you have already paid offline and need help with a payment, contact OnMyAssist with your booking reference and receipt.']
    ]
  }
};

export default function PolicyPage({ policy }) {
  const { title, sections } = policies[policy];
  return (
    <article className="page" lang="en">
      <div className="shell">
        <header className="page-head">
          <h1>{title}</h1>
          <p>Sample policy using dummy business details. The refund timeline and contact details are for demonstration only.</p>
          <p>{sampleDetails.business} · {sampleDetails.website} · {sampleDetails.email}</p>
        </header>
        {sections.map(([heading, body]) => (
          <section className="band" key={heading}>
            <h2>{heading}</h2>
            <p>{body}</p>
          </section>
        ))}
        <Link className="text-link" to="/contact">Contact OnMyAssist</Link>
      </div>
    </article>
  );
}
