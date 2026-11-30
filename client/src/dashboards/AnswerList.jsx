function LocationValue({ value }) {
  const href = `https://www.google.com/maps?q=${value.lat},${value.lng}`;
  return (
    <>
      <a href={href} target="_blank" rel="noreferrer" className="text-link">
        {value.lat.toFixed(5)}, {value.lng.toFixed(5)}
      </a>
      {value.accuracy != null && <span className="muted"> · within {value.accuracy} m</span>}
    </>
  );
}

// Shows a submitted request's answers as label/value rows.
export default function AnswerList({ answers }) {
  if (!answers?.length) return <p className="muted">No details were asked for.</p>;
  return (
    <dl className="answers">
      {answers.map((answer) => (
        <div key={answer.key}>
          <dt>{answer.label}</dt>
          <dd>
            {answer.type === 'location' ? <LocationValue value={answer.value} /> : String(answer.value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
