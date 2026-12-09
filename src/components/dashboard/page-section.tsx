import { SectionSkeleton } from "./section-skeleton";

/**
 * One report on a long, scrolling page: an anchor (`/analytics#acquisition`), a heading and its content. The sidebar
 * highlights the section on screen (`data-spy`).
 */
export function PageSection({ id, title, description, children }: { id?: string; title: string; description?: string; children: React.ReactNode }) {
  return (
    <section id={id} data-spy={id ? "" : undefined} tabIndex={id ? -1 : undefined} aria-labelledby={id ? `${id}-title` : undefined} className="mt-12 scroll-mt-4 border-t border-border pt-8">
      <div className="mb-5">
        <h2 id={id ? `${id}-title` : undefined} className="text-lg font-semibold tracking-tight">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-secondary">{description}</p>}
      </div>
      {children}
    </section>
  );
}

/** What a section shows while its data loads: its heading at once (so jump links land), then placeholder blocks. */
export function PageSectionSkeleton({ id, title, description }: { id: string; title: string; description?: string }) {
  return (
    <PageSection id={id} title={title} description={description}>
      <SectionSkeleton label={`Loading ${title}`} blocks={2} height="h-96" className="mt-0" />
    </PageSection>
  );
}
