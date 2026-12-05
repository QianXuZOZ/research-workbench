import type { Metadata } from "next";
import { ReviewCenter } from "@/components/review-center";
import { getWeeklyReviewData } from "@/lib/workflow-data";

export const metadata: Metadata = { title: "复盘中心" };

export default async function ReviewsPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const params = await searchParams;
  const week = params.week && /^\d{4}-\d{2}-\d{2}$/.test(params.week) ? params.week : undefined;
  return <ReviewCenter initialData={getWeeklyReviewData(week)} />;
}
