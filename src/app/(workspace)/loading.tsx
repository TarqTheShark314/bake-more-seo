export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="space-y-4">
      <div className="skeleton" style={{ width: 180, height: 22 }} />
      <div className="skeleton" style={{ width: 340, height: 12 }} />
      <div className="kpis">
        {["a", "b", "c", "d"].map((key) => (
          <div key={key} className="kpi" aria-hidden>
            <div className="skeleton" style={{ width: "46%" }} />
            <div className="skeleton mt-3" style={{ width: "62%", height: 24 }} />
          </div>
        ))}
      </div>
      <div className="card p-4">
        <div className="skeleton" style={{ width: "100%", height: 140 }} />
      </div>
    </div>
  );
}
