import Link from "next/link";
import { PageHero } from "@/components/PageHero";

export default function NotFound() {
  return (
    <>
      <PageHero eyebrow="Off course" title="Nothing here." em="Back to the open water." lead="The page you asked for is not on this site." small>
        <div className="cta">
          <Link className="btn btn-ink" href="/">
            The homepage
          </Link>
          <Link className="btn btn-line" href="/app">
            The app
          </Link>
        </div>
      </PageHero>
    </>
  );
}
