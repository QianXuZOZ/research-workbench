"use client";

import { useEffect } from "react";
import Link from "next/link";
import { RefreshCw, ShieldAlert } from "lucide-react";

export default function GlobalErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="error-page">
      <ShieldAlert size={34} />
      <h1>页面加载异常</h1>
      <p>系统遇到了未预期的错误，你可以重试或返回驾驶舱。</p>
      <div className="error-page-actions">
        <button className="button primary" onClick={() => retry()}><RefreshCw size={16} />重试</button>
        <Link className="button secondary" href="/dashboard">返回驾驶舱</Link>
      </div>
    </main>
  );
}
