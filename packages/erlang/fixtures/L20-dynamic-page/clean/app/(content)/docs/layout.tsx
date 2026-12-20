export const revalidate = 86400;

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return <article>{children}</article>;
}
