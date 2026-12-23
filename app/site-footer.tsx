import Link from "next/link";

export default function SiteFooter() {
  return <footer className="site-footer">
    <div className="site-footer-inner shell">
      <Link className="footer-brand" href="/">KAZAMA AI</Link>
      <span>Ruang kreatif berbasis AI</span>
      <span>© {new Date().getFullYear()} KAZAMA AI</span>
    </div>
  </footer>;
}
