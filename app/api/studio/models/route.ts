import { GET as getStudioModels } from "@/app/api/posbot/models/route";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  return getStudioModels();
}
