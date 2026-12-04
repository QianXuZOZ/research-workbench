import Link from "next/link";
import { Compass } from "lucide-react";

export default function NotFoundPage() {
  return (
    <main className="error-page">
      <Compass size={34} />
      <h1>404 · 页面不存在</h1>
      <p>访问的地址无效或对应记录已被删除。</p>
      <div className="error-page-actions">
        <Link className="button primary" href="/dashboard">返回驾驶舱</Link>
      </div>
    </main>
  );
}
