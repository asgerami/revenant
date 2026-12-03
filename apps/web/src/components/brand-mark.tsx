export function BrandMark({ className = '' }: { className?: string }): React.ReactElement {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 44 44"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M29.9 7.3a14.7 14.7 0 1 0 6.8 24.1A16.8 16.8 0 1 1 29.9 7.3Z"
        fill="currentColor"
        opacity=".92"
      />
      <path d="M14 35.5V19.2c0-4.1 3.3-7.4 7.4-7.4h1.2c4.1 0 7.4 3.3 7.4 7.4v16.3" stroke="currentColor" strokeWidth="2" />
      <path d="M10.5 35.5h23M18.5 35.5V24h7v11.5M18.5 24l3.5-4.3 3.5 4.3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path className="brand-flame" d="M22 29.8c-1.5-1.6-.5-3.3.4-4.7.2 1.3 1.8 2 1.3 3.6-.2.7-.8 1.2-1.7 1.1Z" fill="#73f5b2" />
    </svg>
  );
}
