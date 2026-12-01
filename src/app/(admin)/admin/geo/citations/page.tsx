/**
 * 引用抽样后台页(GEO 第 3 周批):外部引用零观测,抽样是唯一的「引对了吗」来源。
 *
 * 页面只做编排:抽样单与判定都在服务端(lib/geo/citation-check.ts),写库走
 * /api/geo/citation-checks(admin 会话守卫)。
 */
import CitationSamplingBoard from "@/components/admin/geo/CitationSamplingBoard";
import { requireAdminPage } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

export default async function AdminGeoCitationsPage(): Promise<React.ReactElement> {
  await requireAdminPage();
  return <CitationSamplingBoard />;
}
