import Link from "next/link";
import { BrandStatus } from "@/components/brand-status";

export default function NotFound() {
  return (
    <BrandStatus
      title="Page not found"
      message="That page is not in Bake More SEO."
      action={
        <Link href="/" className="btn btn-primary">
          Back to projects
        </Link>
      }
    />
  );
}
