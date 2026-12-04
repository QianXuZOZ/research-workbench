import type { ModuleConfig } from "@/lib/module-config";
import { listRecordPage } from "@/lib/record-data";
import { ModuleView } from "@/components/module-view";

export function RecordModulePage({ config }: { config: ModuleConfig }) {
  const page = listRecordPage(config.type, { limit: 50, offset: 0 });
  return <ModuleView key={config.type} config={config} initialItems={page.items} initialTotal={page.total} />;
}
