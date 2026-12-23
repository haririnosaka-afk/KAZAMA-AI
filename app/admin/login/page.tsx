import { redirect } from "next/navigation";

export const metadata = { title: "Masuk · KAZAMA AI" };

export default function AdminLoginPage() {
  redirect("/login?next=/admin");
}
