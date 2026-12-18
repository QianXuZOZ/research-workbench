import { PageHeader } from "@/components/page-header";
import { ExploreWorkspace } from "@/components/explore-workspace";

export const metadata = {
  title: "论文探索树",
};

export default async function ExplorePage({
  searchParams,
}: {
  searchParams: Promise<{ topicId?: string; stepId?: string }>;
}) {
  const sp = await searchParams;
  return (
    <div className="module-page explore-page">
      <PageHeader
        title="论文探索树"
        description="AI 辅助出题与拆解并行步骤，本地验证后回写结论与可行性，以分支树收敛论文主线。"
      />
      <ExploreWorkspace initialTopicId={sp.topicId ?? null} initialStepId={sp.stepId ?? null} />
    </div>
  );
}
