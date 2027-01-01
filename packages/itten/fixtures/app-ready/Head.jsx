export const Head = ({ title, text, right }) => (
  <div className="flex flex-wrap items-start justify-between gap-3">
    <div><h2>{title}</h2><p>{text}</p></div>
    {right}
  </div>
);
