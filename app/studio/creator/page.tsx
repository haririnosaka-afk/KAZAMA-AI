import { redirect } from "next/navigation";

// Keep old bookmarks working while using the single unified video generator.
export default function CreatorVideoRedirect() {
  redirect("/studio/generator");
}
