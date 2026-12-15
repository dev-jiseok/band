import Archive from "./Archive";
import { access, snapshot } from "./store";
import { requireChatGPTUser } from "./chatgpt-auth";
import { sampleData } from "./model";
export const dynamic = "force-dynamic";
export default async function Page() {
  await requireChatGPTUser("/");
  const a = await access();
  if (!a)
    return (
      <main className="wrap empty">
        <h1>밴드 초대가 필요합니다</h1>
        <p>관리자에게 로그인 이메일을 알려 주세요.</p>
        <a href="/signout-with-chatgpt?return_to=/" target="_top">
          다른 계정으로 로그인
        </a>
      </main>
    );
  return <Archive initial={await snapshot(a)} samples={sampleData()} />;
}
