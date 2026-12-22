import { requireUser } from "@/lib/access-control";

export default async function CustomerStudioLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  return <div className="customer-area">{children}</div>;
}
