import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FolderPlus,
  KeyRound,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAppState } from '../../context/AppStateContext';
import type { EditorEmailRecord, TestSandboxUser } from '../../types/domain';
import { canReadUserProfile } from '../../utils/securityGuards';

interface AdminSettingsModalProps {
  initialTab?: 'project' | 'members' | 'yaml' | 'testUsers';
  onClose: () => void;
}

export const AdminSettingsModal: React.FC<AdminSettingsModalProps> = ({
  initialTab = 'project',
  onClose,
}) => {
  const {
    currentBundle,
    permissions,
    actor,
    userProfiles,
    updateProjectMeta,
    createProject,
    deleteCurrentProject,
    revokeEditorEmail,
    addAdminUid,
    removeAdminUid,
    exportCurrentProjectYaml,
    importCurrentProjectYaml,
    testUsers,
    activeTestUserUid,
    switchTestUser,
    createTestUser,
    deleteTestUser,
    resetDemoState,
  } = useAppState();

  const [tab, setTab] = useState<'project' | 'members' | 'yaml' | 'testUsers'>(initialTab);

  // プロジェクト設定
  const [projName, setProjName] = useState(currentBundle?.project.name || '');
  const [projDesc, setProjDesc] = useState(currentBundle?.project.description || '');
  const [projPublic, setProjPublic] = useState(currentBundle?.project.isPublic ?? true);

  // 新規プロジェクト作成
  const [newProjName, setNewProjName] = useState('');
  const [newProjDesc, setNewProjDesc] = useState('');
  const [newProjPublic, setNewProjPublic] = useState(true);

  // 管理者任命（プロフィールリスト選択）
  const [selectedAdminCandidateUid, setSelectedAdminCandidateUid] = useState('');

  // YAML バックアップ
  const yamlFileInputRef = useRef<HTMLInputElement | null>(null);
  const [yamlTextPreview, setYamlTextPreview] = useState('');

  // テスト用マルチユーザー作成
  const [testUserName, setTestUserName] = useState('');
  const [testUserEmail, setTestUserEmail] = useState('');
  const [testUserRole, setTestUserRole] = useState<TestSandboxUser['roleHint']>('self_only');

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [confirmDeleteProj, setConfirmDeleteProj] = useState(false);

  // プロフィール名リストによる管理者候補・現在の管理者一覧の構築
  const adminMemberDirectory = useMemo(() => {
    if (!currentBundle) {
      return {
        currentAdmins: [] as Array<{
          uid: string;
          displayName: string;
          subLabel: string | null;
          isOwner: boolean;
          isSelf: boolean;
        }>,
        candidates: [] as Array<{
          uid: string;
          displayName: string;
          optionLabel: string;
          inProject: boolean;
        }>,
        legacyUnlinkedEmailAdmins: [] as EditorEmailRecord[],
      };
    }

    const ownerUid = currentBundle.project.ownerUid;
    const explicitAdminUids = new Set<string>(currentBundle.adminUids ?? []);
    const activeEmailAdminUids = new Set<string>();
    const legacyUnlinkedEmailAdmins: typeof currentBundle.editorEmails = [];

    for (const rec of currentBundle.editorEmails) {
      if (!rec.active) continue;
      let resolvedUid = rec.uid ?? null;
      if (!resolvedUid) {
        const matchedTest = testUsers.find(
          (u) => u.email.toLowerCase() === rec.email.toLowerCase()
        );
        if (matchedTest) resolvedUid = matchedTest.uid;
      }
      if (resolvedUid) {
        activeEmailAdminUids.add(resolvedUid);
      } else {
        legacyUnlinkedEmailAdmins.push(rec);
      }
    }

    const isUidAdmin = (uid: string) =>
      uid === ownerUid || explicitAdminUids.has(uid) || activeEmailAdminUids.has(uid);

    // 収集対象UID（オーナー、既存管理者、プロジェクト内アカウント連携済み人物、公開プロフィール保持者）
    const uidSet = new Set<string>();
    if (ownerUid) uidSet.add(ownerUid);
    for (const uid of explicitAdminUids) uidSet.add(uid);
    for (const uid of activeEmailAdminUids) uidSet.add(uid);
    for (const p of currentBundle.people) {
      if (p.linkedUid) uidSet.add(p.linkedUid);
    }
    for (const [uid, prof] of Object.entries(userProfiles)) {
      if (canReadUserProfile(actor, prof)) {
        uidSet.add(uid);
      }
    }

    const resolveMemberNames = (uid: string) => {
      const person = currentBundle.people.find((p) => p.linkedUid === uid) ?? null;
      const profile = userProfiles[uid];
      const readableProfile = profile && canReadUserProfile(actor, profile) ? profile : null;

      if (readableProfile) {
        const subLabel =
          person && person.displayName !== readableProfile.displayName
            ? `図上の表示名: ${person.displayName}`
            : null;
        const optionLabel =
          person && person.displayName !== readableProfile.displayName
            ? `${readableProfile.displayName}（図上: ${person.displayName}）`
            : readableProfile.displayName;
        return {
          displayName: readableProfile.displayName,
          subLabel,
          optionLabel,
          inProject: Boolean(person),
        };
      }
      if (person) {
        return {
          displayName: person.displayName,
          subLabel: '非公開プロフィール',
          optionLabel: person.displayName,
          inProject: true,
        };
      }
      return {
        displayName: uid === ownerUid ? 'プロジェクトオーナー' : '登録済み管理者',
        subLabel: null,
        optionLabel: uid === ownerUid ? 'プロジェクトオーナー' : '登録済み管理者',
        inProject: false,
      };
    };

    const currentAdmins: Array<{
      uid: string;
      displayName: string;
      subLabel: string | null;
      isOwner: boolean;
      isSelf: boolean;
    }> = [];
    const candidates: Array<{
      uid: string;
      displayName: string;
      optionLabel: string;
      inProject: boolean;
    }> = [];

    for (const uid of uidSet) {
      const info = resolveMemberNames(uid);
      if (isUidAdmin(uid)) {
        currentAdmins.push({
          uid,
          displayName: info.displayName,
          subLabel: info.subLabel,
          isOwner: uid === ownerUid,
          isSelf: Boolean(actor.uid && actor.uid === uid),
        });
      } else {
        candidates.push({
          uid,
          displayName: info.displayName,
          optionLabel: info.optionLabel,
          inProject: info.inProject,
        });
      }
    }

    currentAdmins.sort((a, b) => {
      if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
      return a.displayName.localeCompare(b.displayName, 'ja');
    });
    candidates.sort((a, b) => {
      if (a.inProject !== b.inProject) return a.inProject ? -1 : 1;
      return a.displayName.localeCompare(b.displayName, 'ja');
    });

    return { currentAdmins, candidates, legacyUnlinkedEmailAdmins };
  }, [actor, currentBundle, testUsers, userProfiles]);

  if (!currentBundle) return null;

  const handleSaveProjectMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await updateProjectMeta({
        name: projName.trim(),
        description: projDesc.trim(),
        isPublic: projPublic,
      });
      setFeedback({ type: 'success', text: 'プロジェクト設定を更新しました。' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleCreateNewProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await createProject(newProjName, newProjDesc, newProjPublic);
      setNewProjName('');
      setNewProjDesc('');
      setFeedback({ type: 'success', text: '新しいプロジェクトを作成し、切り替えました。' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleAppointAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!selectedAdminCandidateUid) {
      setFeedback({ type: 'error', text: '管理者に任命するメンバーをリストから選択してください。' });
      return;
    }
    const targetCandidate = adminMemberDirectory.candidates.find(
      (c) => c.uid === selectedAdminCandidateUid
    );
    try {
      await addAdminUid(selectedAdminCandidateUid);
      setSelectedAdminCandidateUid('');
      setFeedback({
        type: 'success',
        text: `「${targetCandidate?.displayName || '選択したメンバー'}」をプロジェクト管理者に任命しました。`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleRevokeAdmin = async (targetUid: string, displayName: string) => {
    setFeedback(null);
    try {
      await removeAdminUid(targetUid);
      setFeedback({
        type: 'success',
        text: `「${displayName}」のプロジェクト管理者権限を解除しました。`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleDownloadYaml = () => {
    setFeedback(null);
    try {
      const yamlStr = exportCurrentProjectYaml();
      setYamlTextPreview(yamlStr);
      const blob = new Blob([yamlStr], { type: 'text/yaml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = currentBundle.project.name.replace(/[\\/:*?"<>|\s]+/g, '_');
      const dateStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `kizunamap_backup_${safeName}_${dateStr}.yaml`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setFeedback({
        type: 'success',
        text: 'ローカルへYAMLバックアップファイルを退避（ダウンロード）しました。',
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleYamlFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    try {
      const text = await file.text();
      setYamlTextPreview(text);
      const res = await importCurrentProjectYaml(text);
      const warnSuffix =
        res.warnings.length > 0 ? `（注意: ${res.warnings.join(' / ')}）` : '';
      setFeedback({
        type: 'success',
        text: `YAMLバックアップからの取込（復元）が完了しました。${warnSuffix}`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      e.target.value = '';
    }
  };

  const handleImportFromTextarea = async () => {
    setFeedback(null);
    try {
      const res = await importCurrentProjectYaml(yamlTextPreview);
      const warnSuffix =
        res.warnings.length > 0 ? `（注意: ${res.warnings.join(' / ')}）` : '';
      setFeedback({
        type: 'success',
        text: `YAMLテキストからの取込が完了しました。${warnSuffix}`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleCreateTestUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const created = await createTestUser({
        displayName: testUserName,
        email: testUserEmail,
        roleHint: testUserRole,
      });
      setTestUserName('');
      setTestUserEmail('');
      setFeedback({
        type: 'success',
        text: `テスト用ユーザー「${created.displayName} (${created.email})」を作成しました。一覧の「このユーザーで操作」または画面上部のスイッチャーからすぐに切り替えられます。`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const shareUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}?project=${currentBundle.project.id}`
      : `?project=${currentBundle.project.id}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-3xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92dvh] flex flex-col">
        {/* ヘッダー */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <ShieldCheck size={20} className="text-indigo-400" />
            <div>
              <h2 className="text-base font-extrabold">
                プロジェクト管理・YAML退避/取込
              </h2>
              <p className="text-[11px] text-slate-300">
                現在の操作アカウント: {actor.email || '未ログイン'} / 管理者権限:{' '}
                {permissions.isAdmin ? 'あり' : 'なし'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            data-testid="admin-modal-close-btn"
            className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            <X size={20} />
          </button>
        </div>

        {/* タブバー（縦座標がずれないよう全タブ共通の inline-flex items-center 構造に統一） */}
        <div className="flex items-center border-b border-slate-200 bg-slate-50 px-4 gap-1 overflow-x-auto">
          <button
            type="button"
            onClick={() => {
              setTab('project');
              setFeedback(null);
            }}
            className={`inline-flex items-center px-4 py-3 text-xs font-bold border-b-2 transition whitespace-nowrap ${
              tab === 'project'
                ? 'border-indigo-600 text-indigo-700 bg-white'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            1. プロジェクト・公開設定
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('members');
              setFeedback(null);
            }}
            className={`inline-flex items-center px-4 py-3 text-xs font-bold border-b-2 transition whitespace-nowrap ${
              tab === 'members'
                ? 'border-indigo-600 text-indigo-700 bg-white'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            2. 管理者メンバー管理
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('yaml');
              setFeedback(null);
            }}
            className={`inline-flex items-center px-4 py-3 text-xs font-bold border-b-2 transition whitespace-nowrap ${
              tab === 'yaml'
                ? 'border-indigo-600 text-indigo-700 bg-white'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            3. YAMLバックアップ退避・取込
          </button>
        </div>

        {/* コンテンツ */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {feedback && (
            <div
              className={`flex items-start gap-2 rounded-xl border p-3.5 text-xs font-semibold ${
                feedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 size={16} className="shrink-0 mt-0.5 text-emerald-600" />
              ) : (
                <AlertTriangle size={16} className="shrink-0 mt-0.5 text-rose-600" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* TAB 1: プロジェクト・公開設定 */}
          {tab === 'project' && (
            <div className="space-y-6">
              <form onSubmit={handleSaveProjectMeta} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    プロジェクト名
                  </label>
                  <input
                    type="text"
                    required
                    disabled={!permissions.isEditor}
                    value={projName}
                    onChange={(e) => setProjName(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm disabled:bg-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    プロジェクト説明
                  </label>
                  <textarea
                    rows={2}
                    disabled={!permissions.isEditor}
                    value={projDesc}
                    onChange={(e) => setProjDesc(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm disabled:bg-slate-100"
                  />
                </div>

                {/* 公開設定とURL限定公開の注意説明 */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                        {projPublic ? (
                          <>
                            <Eye size={15} className="text-emerald-600" />
                            公開プロジェクト（URLを知っている人はログインなしで閲覧可能）
                          </>
                        ) : (
                          <>
                            <EyeOff size={15} className="text-amber-600" />
                            非公開プロジェクト（管理者のみ閲覧可能）
                          </>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        ※公開設定の変更は管理者のみ可能です。
                      </p>
                    </div>
                    <label className="relative inline-flex cursor-pointer items-center">
                      <input
                        type="checkbox"
                        disabled={!permissions.isAdmin}
                        checked={projPublic}
                        onChange={(e) => setProjPublic(e.target.checked)}
                        className="peer sr-only"
                      />
                      <div className="h-6 w-11 rounded-full bg-slate-300 after:absolute after:top-0.5 after:left-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:transition-all peer-checked:bg-emerald-600 peer-checked:after:translate-x-full peer-disabled:opacity-50" />
                    </label>
                  </div>

                  <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-[11px] text-amber-900 space-y-1">
                    <p className="font-bold flex items-center gap-1">
                      <AlertTriangle size={13} className="text-amber-600" />
                      URL識別子と公開に関するセキュリティ上の注意
                    </p>
                    <p>
                      プロジェクトURLには推測しにくい識別子（<code>{currentBundle.project.id}</code>）を使用し、<code>noindex, nofollow</code> で検索エンジンへの掲載を抑制していますが、<strong>URL限定公開は暗号化やアクセス制限による秘密保持の仕組みではありません</strong>。社外秘・機密情報を含む場合は必ず「非公開プロジェクト」に設定してください。
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono text-slate-600"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(shareUrl);
                        setFeedback({ type: 'success', text: '共有URLをクリップボードにコピーしました。' });
                      }}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                    >
                      <Copy size={13} /> URLコピー
                    </button>
                  </div>
                </div>

                {permissions.isEditor && (
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="rounded-xl bg-indigo-600 px-5 py-2 text-xs font-bold text-white hover:bg-indigo-700"
                    >
                      プロジェクト設定を保存
                    </button>
                  </div>
                )}
              </form>

              {/* 新規プロジェクト作成（運営アカウントのみ） */}
              <div className="border-t border-slate-200 pt-5 space-y-3">
                <h3 className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
                  <FolderPlus size={15} className="text-indigo-600" />
                  新規プロジェクト作成（事前登録された運営アカウントのみ可能）
                </h3>
                <form onSubmit={handleCreateNewProject} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                  <div className="md:col-span-4">
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      新規プロジェクト名
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="例: 2027年度 新規事業体制"
                      value={newProjName}
                      onChange={(e) => setNewProjName(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="md:col-span-5">
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      説明
                    </label>
                    <input
                      type="text"
                      placeholder="プロジェクトの目的・概要"
                      value={newProjDesc}
                      onChange={(e) => setNewProjDesc(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="md:col-span-3 flex items-center justify-end gap-2">
                    <label className="text-xs font-semibold text-slate-700 flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={newProjPublic}
                        onChange={(e) => setNewProjPublic(e.target.checked)}
                      />
                      公開
                    </label>
                    <button
                      type="submit"
                      className="rounded-lg bg-slate-800 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-slate-900"
                    >
                      作成
                    </button>
                  </div>
                </form>
              </div>

              {/* プロジェクト削除とデモ初期化 */}
              {permissions.isAdmin && (
                <div className="border-t border-slate-200 pt-5 flex items-center justify-between flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      resetDemoState();
                      setFeedback({ type: 'success', text: '初期デモデータにリセットしました。' });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <RotateCcw size={14} /> 初期デモデータに戻す
                  </button>

                  {(actor.isOperator || (actor.uid && currentBundle.project.ownerUid === actor.uid)) &&
                    (!confirmDeleteProj ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteProj(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 size={14} /> このプロジェクトを削除
                      </button>
                    ) : (
                      <div className="flex items-center gap-2 bg-rose-50 border border-rose-200 px-3 py-1.5 rounded-xl">
                        <span className="text-xs font-bold text-rose-800">本当に削除しますか？</span>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteCurrentProject();
                            onClose();
                          }}
                          className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-bold text-white hover:bg-rose-700"
                        >
                          削除実行
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteProj(false)}
                          className="rounded-lg bg-white border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-600"
                        >
                          キャンセル
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: 管理者メンバー管理 */}
          {tab === 'members' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-600 space-y-1">
                <p className="font-bold text-slate-800 flex items-center gap-1.5">
                  <KeyRound size={14} className="text-indigo-600" />
                  プロジェクト管理者権限とグループ内ロールの分離
                </p>
                <ul className="list-disc list-inside space-y-0.5 text-[11px] text-slate-500">
                  <li>図の中のグループ役割（「管理者」「責任者」など）を設定しても、このアプリの管理者権限は付与されません。</li>
                  <li>Googleアカウント連携済みのメンバーをリスト（プロフィール名）から選択して、プロジェクト管理者の任命・解除を行えます。</li>
                  <li>任命された管理者も、他のメンバーを管理者に任命・解除できます（オーナーおよび操作中の自分自身は解除不可）。</li>
                </ul>
              </div>

              {!permissions.isAdmin ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs font-semibold text-amber-800">
                  管理者リストの一覧閲覧・任命・解除は管理者のみ可能です。
                </div>
              ) : (
                <>
                  <form onSubmit={handleAppointAdmin} className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={selectedAdminCandidateUid}
                      onChange={(e) => setSelectedAdminCandidateUid(e.target.value)}
                      disabled={adminMemberDirectory.candidates.length === 0}
                      data-testid="admin-candidate-select"
                      className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-800 disabled:bg-slate-100 disabled:text-slate-400"
                    >
                      <option value="">
                        {adminMemberDirectory.candidates.length === 0
                          ? '任命可能なアカウント連携済みメンバーがいません'
                          : '管理者に任命するメンバー（プロフィール名）を選択...'}
                      </option>
                      {adminMemberDirectory.candidates.map((cand) => (
                        <option key={cand.uid} value={cand.uid}>
                          {cand.optionLabel}
                          {!cand.inProject ? '（プロジェクト未参加）' : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      disabled={!selectedAdminCandidateUid}
                      data-testid="appoint-admin-btn"
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      <UserPlus size={14} /> 管理者に任命
                    </button>
                  </form>

                  <div className="space-y-2">
                    <h4 className="text-xs font-bold text-slate-700">
                      現在のプロジェクト管理者（{adminMemberDirectory.currentAdmins.length}名）
                    </h4>
                    {adminMemberDirectory.currentAdmins.length === 0 ? (
                      <p className="text-xs text-slate-400">登録されている管理者はいません。</p>
                    ) : (
                      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                        {adminMemberDirectory.currentAdmins.map((member) => (
                          <div
                            key={member.uid}
                            className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center flex-wrap gap-2">
                                <span className="font-bold text-slate-800 truncate">
                                  {member.displayName}
                                </span>
                                {member.isOwner ? (
                                  <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                                    オーナー（常時管理者）
                                  </span>
                                ) : (
                                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                    管理者権限あり
                                  </span>
                                )}
                                {member.isSelf && (
                                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                                    自分
                                  </span>
                                )}
                              </div>
                              {member.subLabel && (
                                <p className="text-[11px] text-slate-400 mt-0.5">
                                  {member.subLabel}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {member.isOwner ? (
                                <span className="text-[11px] font-semibold text-slate-400">
                                  解除不可
                                </span>
                              ) : member.isSelf ? (
                                <span className="text-[11px] font-semibold text-slate-400">
                                  操作中（解除不可）
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  data-testid={`revoke-admin-btn-${member.uid}`}
                                  onClick={() =>
                                    handleRevokeAdmin(member.uid, member.displayName)
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 hover:bg-rose-100"
                                >
                                  <UserMinus size={13} /> 権限を解除
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {adminMemberDirectory.legacyUnlinkedEmailAdmins.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-slate-200">
                      <h4 className="text-xs font-bold text-slate-600">
                        旧メールアドレス登録の管理者（アカウント未連携）
                      </h4>
                      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                        {adminMemberDirectory.legacyUnlinkedEmailAdmins.map((rec) => (
                          <div
                            key={rec.email}
                            className="flex items-center justify-between px-4 py-2.5 text-xs"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-semibold text-slate-700">
                                {rec.email}
                              </span>
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                旧登録
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={async () => {
                                setFeedback(null);
                                try {
                                  await revokeEditorEmail(rec.email);
                                  setFeedback({
                                    type: 'success',
                                    text: '旧メールアドレス登録の管理者権限を解除しました。',
                                  });
                                } catch (err) {
                                  setFeedback({
                                    type: 'error',
                                    text: err instanceof Error ? err.message : String(err),
                                  });
                                }
                              }}
                              className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 hover:bg-rose-100"
                            >
                              権限を解除
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* TAB 3: YAMLバックアップ退避・取込（管理者専用） */}
          {tab === 'yaml' && (
            <div className="space-y-4">
              {!permissions.isAdmin ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs font-bold text-rose-800">
                  YAMLバックアップの退避（エクスポート）および取込（インポート）はプロジェクト管理者のみ実行できます。
                </div>
              ) : (
                <>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-600 space-y-1">
                    <p className="font-bold text-slate-800">
                      ローカルYAMLバックアップ（退避・取込）仕様
                    </p>
                    <ul className="list-disc list-inside space-y-0.5 text-[11px] text-slate-500">
                      <li>プロジェクト基本情報、大・小グループ階層、人物（プロジェクト管理項目）、所属・ロール、関係線、全タブの座標、グループ画像・未連携仮画像を1つの <code>.yaml</code> ファイルに退避・復元できます。</li>
                      <li>セキュリティ保護のため、他人の非公開本人プロフィールや招待メールアドレスはYAMLに含めず、取込時も他人の本人プロフィール（<code>userProfiles</code>）は一切書き換えません。</li>
                    </ul>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={handleDownloadYaml}
                      className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-indigo-700"
                      data-testid="export-yaml-btn"
                    >
                      <Download size={15} />
                      YAMLファイルをローカルへ退避（ダウンロード）
                    </button>

                    <input
                      ref={yamlFileInputRef}
                      type="file"
                      accept=".yaml,.yml,text/yaml,application/x-yaml"
                      onChange={handleYamlFileUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => yamlFileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-2.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100"
                      data-testid="import-yaml-file-btn"
                    >
                      <Upload size={15} />
                      YAMLファイルを選択して取込（復元）
                    </button>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-700">
                        YAMLプレビュー / 直接編集して取込
                      </label>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setYamlTextPreview(exportCurrentProjectYaml())}
                          className="text-xs font-semibold text-indigo-600 hover:underline"
                        >
                          現在の状態をYAML生成して表示
                        </button>
                        {yamlTextPreview.trim() && (
                          <button
                            type="button"
                            onClick={handleImportFromTextarea}
                            className="rounded-lg bg-slate-800 px-3 py-1 text-xs font-bold text-white hover:bg-slate-900"
                            data-testid="apply-yaml-textarea-btn"
                          >
                            このYAML内容を取込反映
                          </button>
                        )}
                      </div>
                    </div>
                    <textarea
                      rows={11}
                      value={yamlTextPreview}
                      onChange={(e) => setYamlTextPreview(e.target.value)}
                      placeholder="ここにYAMLバックアップの内容が表示されます。直接貼り付けて「このYAML内容を取込反映」を押すことも可能です。"
                      className="w-full rounded-xl border border-slate-300 bg-slate-950 text-emerald-300 p-3.5 text-xs font-mono leading-relaxed"
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 4: テスト用複数ユーザー作成・切り替え機能 */}
          {tab === 'testUsers' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-indigo-50/70 border border-indigo-200 p-3.5 text-xs text-indigo-950 space-y-1">
                <p className="font-bold flex items-center gap-1.5">
                  <Users size={15} className="text-indigo-600" />
                  管理者用：テスト用仮想ユーザーの作成・ワンクリック切り替え
                </p>
                <p className="text-[11px] text-indigo-800">
                  あなたが1人で「本人プロフィールの編集」「メールアドレス宛てひも付け招待の承認」「編集者権限」「編集権限なし本人」「未ログイン閲覧」をすべてテストできるよう、複数のテストユーザーを作成して瞬時にログイン状態（UID・メールアドレス）を切り替えられます。
                </p>
              </div>

              {/* テストユーザー新規追加フォーム */}
              <form
                onSubmit={handleCreateTestUser}
                className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end bg-slate-50 p-3.5 rounded-xl border border-slate-200"
              >
                <div className="md:col-span-4">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    テストユーザー表示名
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="例: 田中 テスト（本人確認用）"
                    value={testUserName}
                    onChange={(e) => setTestUserName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  />
                </div>
                <div className="md:col-span-4">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    テスト用Googleメールアドレス
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="例: tanaka.test@example.com"
                    value={testUserEmail}
                    onChange={(e) => setTestUserEmail(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    初期ロール種別
                  </label>
                  <select
                    value={testUserRole}
                    onChange={(e) =>
                      setTestUserRole(e.target.value as TestSandboxUser['roleHint'])
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="self_only">編集権限なし本人</option>
                    <option value="editor">プロジェクト編集者</option>
                    <option value="unauthorized">未許可アカウント</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <button
                    type="submit"
                    className="w-full rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
                    data-testid="create-test-user-btn"
                  >
                    ＋ ユーザー作成
                  </button>
                </div>
              </form>

              {/* テストユーザー一覧 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-700">
                    登録済みテストユーザー一覧（クリックで現在の操作アカウントを切り替え）
                  </h4>
                  <button
                    type="button"
                    onClick={() => switchTestUser(null)}
                    className={`rounded-lg px-3 py-1 text-xs font-bold border transition ${
                      activeTestUserUid === null
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    未ログイン（ゲスト閲覧者）に切替
                  </button>
                </div>

                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {testUsers.map((u) => {
                    const isCurrent = activeTestUserUid === u.uid;
                    return (
                      <div
                        key={u.uid}
                        className={`flex items-center justify-between px-4 py-3 text-xs ${
                          isCurrent ? 'bg-indigo-50/70' : ''
                        }`}
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900">{u.displayName}</span>
                            <span className="font-mono text-[11px] text-slate-500">
                              &lt;{u.email}&gt;
                            </span>
                            {isCurrent && (
                              <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                操作中
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono">
                            UID: {u.uid}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {!isCurrent && (
                            <button
                              type="button"
                              onClick={() => switchTestUser(u.uid)}
                              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
                            >
                              このユーザーで操作
                            </button>
                          )}
                          {u.uid !== 'uid_admin_owner' && (
                            <button
                              type="button"
                              onClick={() => deleteTestUser(u.uid)}
                              className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"
                              title="テストユーザーを削除"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
