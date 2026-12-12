export function FolderPageSkeleton() {
  return (
    <div className="page-container skeleton-page" aria-hidden>
      <div className="skeleton skeleton-eyebrow" />
      <div className="skeleton skeleton-title" />
      <div className="skeleton skeleton-line" />
      <div className="skeleton skeleton-line skeleton-line-short" />
      <div className="folder-grid skeleton-grid">
        {Array.from({ length: 4 }).map((_, index) => (
          <div className="skeleton skeleton-card" key={index} />
        ))}
      </div>
      <div className="skeleton-list">
        {Array.from({ length: 4 }).map((_, index) => (
          <div className="skeleton skeleton-row" key={index} />
        ))}
      </div>
    </div>
  );
}

export function AdminContentSkeleton() {
  return (
    <div className="skeleton-page" aria-hidden>
      <div className="skeleton skeleton-eyebrow" />
      <div className="skeleton skeleton-title skeleton-title-sm" />
      <div className="skeleton-list">
        {Array.from({ length: 6 }).map((_, index) => (
          <div className="skeleton skeleton-row" key={index} />
        ))}
      </div>
    </div>
  );
}