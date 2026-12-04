"use client";

import { useEffect } from "react";
import Link from "next/link";
import { RefreshCw, ShieldAlert } from "lucide-react";

export default function WorkspaceErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="load-error">
      <ShieldAlert size={30} />
      <h2>工作区视图发生错误</h2>
      <p>{error.message || "请求未能正常完成，请稍后重试。"}</p>
      <div className="error-page-actions">
        <button className="button primary" onClick={() => retry()}><RefreshCw size={16} />重试</button>
        <Link className="button secondary" href="/dashboard">返回驾驶舱</Link>
      </div>
    </div>
  );
}
