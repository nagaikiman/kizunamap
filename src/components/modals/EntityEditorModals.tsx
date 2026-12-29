import React, { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Eye,
  GitCommitHorizontal,
  Globe,
  ImagePlus,
  Link2,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useAppState } from '../../context/AppStateContext';
import type {
  AvailabilityStatus,
  EntityKind,
  Group,
  GroupLink,
  HandleSide,
  Person,
  RelationDirection,
  RelationLineStyle,
} from '../../types/domain';
import {
  analyzeGroupDeletionImpact,
  formatGroupHierarchyName,
  sortGroupsHierarchically,
  validateAndAnalyzeGroupParentChange,
} from '../../utils/groupRules';
import {
  canAssignRoleTag,
  canDeletePersonCard,
  canManageRelationship,
  canReadUserProfile,
  getPersonPrivilegeRole,
} from '../../utils/securityGuards';
import { generateUnfathomableId } from '../../utils/validation';
import { normalizeGoogleCalendarId } from '../../utils/googleCalendar';
import { AvatarBadge, AVATAR_PRESET_OPTIONS } from '../common/AvatarBadge';
import { IconCropperModal } from './IconCropperModal';

const COLOR_PALETTE = [
  '#2563eb',
  '#ef4444',
  '#db2777',
  '#059669',
  '#7c3aed',
  '#0891b2',
  '#ea580c',
  '#4f46e5',
  '#64748b',
];

// ============================================================================
// 1. 人物（プロジェクト管理項目＋所属ロール一括設定）エディタモーダル
// ============================================================================
interface PersonEditorModalProps {
  personId?: string | null; // null の場合は新規作成
  onClose: () => void;
}

export const PersonEditorModal: React.FC<PersonEditorModalProps> = ({ personId, onClose }) => {
  const {
    currentBundle,
    actor,
    permissions,
    testUsers,
    userProfiles,
    upsertPerson,
    deletePersonWithCascade,
    upsertMembership,
    deleteMembership,
  } = useAppState();

  const existing = personId
    ? currentBundle?.people.find((p) => p.id === personId) || null
    : !permissions.isEditor && actor.uid
    ? currentBundle?.people.find((p) => p.linkedUid === actor.uid) || null
    : null;

  const isSelfRegistration = !existing && !permissions.isEditor && Boolean(actor.uid);
  const isEditingOwnCard = Boolean(
    actor.uid && (isSelfRegistration || existing?.linkedUid === actor.uid)
  );
  const defaultSelfName =
    isSelfRegistration && actor.uid ? userProfiles[actor.uid]?.displayName || '' : '';

  const [displayName, setDisplayName] = useState(existing?.displayName || defaultSelfName);
  const [globalRoleIds, setGlobalRoleIds] = useState<string[]>(existing?.globalRoleIds || []);
  const [skillIds, setSkillIds] = useState<string[]>(existing?.skillIds || []);
  const [interestIds, setInterestIds] = useState<string[]>(existing?.interestIds || []);
  const [currentChallenge, setCurrentChallenge] = useState(existing?.currentChallenge || '');
  const [availabilityStatus, setAvailabilityStatus] = useState<AvailabilityStatus>(
    existing?.availabilityStatus || 'unset'
  );
  const [color, setColor] = useState(existing?.color || '#2563eb');
  const [projectMemo, setProjectMemo] = useState(existing?.projectMemo || '');
  const [avatarPreset, setAvatarPreset] = useState(existing?.avatarPreset || 'user');
  const [tempIconData, setTempIconData] = useState<{ dataUrl: string; byteSize: number } | null | undefined>(
    undefined
  );
  const [showIconCropper, setShowIconCropper] = useState(false);

  // 新規所属追加用ステート
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [selectedGroupRoleIds, setSelectedGroupRoleIds] = useState<string[]>([]);
  const [membershipMemo, setMembershipMemo] = useState('');

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!currentBundle) return null;

  const existingTempIconUrl =
    existing?.tempIconId ? currentBundle.projectIcons[existing.tempIconId]?.dataUrl : null;
  const previewIconUrl =
    tempIconData === null ? null : tempIconData?.dataUrl ?? existingTempIconUrl;

  const currentMemberships = existing
    ? currentBundle.memberships.filter((m) => m.personId === existing.id)
    : [];

  const handleSavePerson = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!displayName.trim()) {
      setErrorMsg('プロジェクト上の表示名を入力してください。');
      return;
    }
    try {
      const targetId = existing ? existing.id : generateUnfathomableId('person');
      await upsertPerson(
        {
          id: targetId,
          displayName: displayName.trim(),
          globalRoleIds,
          skillIds,
          interestIds,
          currentChallenge: currentChallenge.trim(),
          availabilityStatus,
          color,
          projectMemo: projectMemo.trim(),
          tempIconId: existing?.tempIconId || null,
          tempIconRevision: existing?.tempIconRevision || 0,
          avatarPreset,
        },
        tempIconData
      );

      // グループ所属も選択されていたら同時に保存（新規・編集共通）
      if (selectedGroupId) {
        await upsertMembership({
          id: generateUnfathomableId('mem'),
          personId: targetId,
          groupId: selectedGroupId,
          roleIds: selectedGroupRoleIds,
          memo: membershipMemo.trim(),
        });
      }

      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddOrUpdateMembership = async () => {
    if (!existing || !selectedGroupId) return;
    setErrorMsg(null);
    try {
      await upsertMembership({
        id: generateUnfathomableId('mem'),
        personId: existing.id,
        groupId: selectedGroupId,
        roleIds: selectedGroupRoleIds,
        memo: membershipMemo.trim(),
      });
      setSelectedGroupId('');
      setSelectedGroupRoleIds([]);
      setMembershipMemo('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleInArray = (arr: string[], id: string) =>
    arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92dvh] flex flex-col">
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between shrink-0">
          <h3 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
            <UserPlus size={17} className="text-indigo-600" />
            {existing
              ? `人物・ロール設定の編集: ${existing.displayName}`
              : isSelfRegistration
              ? '自分の人物カードを追加（あなたのGoogleアカウントに紐づけ）'
              : '人物の新規登録（Googleアカウント不要でも登録可）'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-200"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSavePerson} className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1">
          {isSelfRegistration && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 space-y-1">
              <p className="font-bold">
                あなたのGoogleアカウントに紐づく人物カード（1アカウントにつき1名まで）を追加します
              </p>
              <p className="text-[11px] text-emerald-800">
                追加後は、あなた自身のプロフィール・所属グループ・関係線を自由に編集できます（メールアドレスは管理者以外に公開されません）。
              </p>
            </div>
          )}
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
              {errorMsg}
            </div>
          )}

          {/* 基本情報・カラー・仮アイコン */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
            <div className="md:col-span-7 space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  プロジェクト上の表示名 <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  placeholder="例: 鈴木 一郎"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  図の表示色
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  {COLOR_PALETTE.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setColor(c)}
                      className={`w-6 h-6 rounded-full border-2 transition ${
                        color === c ? 'border-slate-900 scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                  <input
                    type="color"
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                    className="w-7 h-7 rounded cursor-pointer border border-slate-300"
                  />
                </div>
              </div>
            </div>

            {/* アイコン設定（未連携人物は編集者が仮アイコンを設定可能、連携済みは本人のみ変更可） */}
            <div className="md:col-span-5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
              <div className="flex items-center gap-3">
                <AvatarBadge
                  name={displayName || '新'}
                  color={color}
                  iconDataUrl={previewIconUrl}
                  preset={avatarPreset}
                  size="lg"
                />
                <div className="space-y-1 text-xs">
                  <span className="font-bold text-slate-700 block">
                    {isEditingOwnCard
                      ? 'あなたのアイコン画像'
                      : existing?.linkedUid
                      ? '本人アカウント連携済み'
                      : '未連携人物の仮アイコン'}
                  </span>
                  {existing?.linkedUid && !isEditingOwnCard ? (
                    <span className="text-[11px] text-amber-700 block">
                      ※本人連携済のため、他人のアイコンは変更できません。
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowIconCropper(true)}
                      className="inline-flex items-center gap-1 rounded-lg bg-white border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <ImagePlus size={13} /> {isEditingOwnCard ? 'アイコン画像を設定' : '仮画像を設定'}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between text-xs pt-1">
                <span className="text-slate-500">代替プリセット:</span>
                <select
                  value={avatarPreset}
                  onChange={(e) => setAvatarPreset(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  {AVATAR_PRESET_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* 全体での役割・肩書（複数タグ選択） */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-700">
              全体での役割・肩書（複数選択可・メイン表示）
            </label>
            <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
              {currentBundle.project.roleTags.map((tag) => {
                const selected = globalRoleIds.includes(tag.id);
                const allowed = canAssignRoleTag(actor, tag, currentBundle, null);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    disabled={!allowed}
                    title={
                      !allowed
                        ? 'この役職ロールは管理者またはグループオーナーのみ付与・解除できます'
                        : undefined
                    }
                    onClick={() => {
                      if (!allowed) return;
                      setGlobalRoleIds((prev) => toggleInArray(prev, tag.id));
                    }}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition border ${
                      selected
                        ? 'text-white shadow-xs border-transparent'
                        : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                    } ${!allowed ? 'opacity-55 cursor-not-allowed' : ''}`}
                    style={selected ? { backgroundColor: tag.color } : undefined}
                  >
                    {!allowed && <Lock size={11} />}
                    {selected ? '✓ ' : '+ '}
                    {tag.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* スキル（複数タグ選択） */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-700">
              スキル（複数選択可）
            </label>
            <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
              {currentBundle.project.skillTags.map((tag) => {
                const selected = skillIds.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => setSkillIds((prev) => toggleInArray(prev, tag.id))}
                    className={`rounded-full px-2.5 py-1 text-xs font-semibold transition border ${
                      selected
                        ? 'text-white border-transparent'
                        : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                    }`}
                    style={selected ? { backgroundColor: tag.color } : undefined}
                  >
                    {selected ? '✓ ' : '+ '}
                    {tag.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 関心・やってみたいテーマタグ */}
          {(currentBundle.project.interestTags ?? []).length > 0 && (
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-700">
                関心・やってみたいテーマ（複数選択可・勉強会/イベント企画の参考に）
              </label>
              <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
                {(currentBundle.project.interestTags ?? []).map((tag) => {
                  const selected = interestIds.includes(tag.id);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      onClick={() => setInterestIds((prev) => toggleInArray(prev, tag.id))}
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold transition border ${
                        selected
                          ? 'text-white border-transparent'
                          : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                      }`}
                      style={selected ? { backgroundColor: tag.color } : undefined}
                    >
                      {selected ? '✓ #' : '+ #'}
                      {tag.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 今これにチャレンジ中！ ＆ イベント・声かけステータス */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-7">
              <label className="block text-xs font-bold text-slate-700 mb-1">
                🔥 今これにチャレンジ中！（最大140文字）
              </label>
              <input
                type="text"
                maxLength={140}
                placeholder="例: 生成AIエージェント構築にチャレンジ中！"
                value={currentChallenge}
                onChange={(e) => setCurrentChallenge(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs"
              />
            </div>
            <div className="md:col-span-5">
              <label className="block text-xs font-bold text-slate-700 mb-1">
                イベント・声かけステータス
              </label>
              <select
                value={availabilityStatus}
                onChange={(e) => setAvailabilityStatus(e.target.value as AvailabilityStatus)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
              >
                <option value="unset">未設定</option>
                <option value="open">🟢 イベント誘ってOK・相談歓迎</option>
                <option value="interested">🟡 テーマ次第で参加したい</option>
                <option value="busy">🟠 今は集中・多忙期</option>
              </select>
            </div>
          </div>

          {/* 所属グループと所属先ごとの役割管理 */}
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/30 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-extrabold text-indigo-950 flex items-center gap-1.5">
                <Building2 size={15} className="text-indigo-600" />
                グループ所属と所属先ごとの役割（ロール）
              </h4>
              <span className="text-[11px] text-indigo-700">
                ※小グループ所属と大グループ直接所属は別管理です（自動作成しません）
              </span>
            </div>

            {/* 既存所属一覧 */}
            {existing && currentMemberships.length > 0 && (
              <div className="space-y-2">
                {currentMemberships.map((m) => {
                  const grp = currentBundle.groups.find((g) => g.id === m.groupId);
                  if (!grp) return null;
                  return (
                    <div
                      key={m.id}
                      className="rounded-xl bg-white border border-slate-200 p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={{ backgroundColor: grp.color }}
                          />
                          <span className="text-xs font-bold text-slate-800">
                            {formatGroupHierarchyName(grp, currentBundle.groups)}
                          </span>
                          <span className="text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                            {grp.kind === 'large' ? '大グループ直接' : '小グループ'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => deleteMembership(m.id)}
                          className="text-xs text-rose-600 hover:underline flex items-center gap-1"
                        >
                          <Trash2 size={12} /> 所属解除
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {currentBundle.project.roleTags.map((rTag) => {
                          const hasRole = m.roleIds.includes(rTag.id);
                          const allowed = canAssignRoleTag(actor, rTag, currentBundle, m.groupId);
                          return (
                            <button
                              key={rTag.id}
                              type="button"
                              disabled={!allowed}
                              title={
                                !allowed
                                  ? 'この役職ロールは管理者またはグループオーナーのみ付与・解除できます'
                                  : undefined
                              }
                              onClick={() => {
                                if (!allowed) return;
                                const nextRoles = toggleInArray(m.roleIds, rTag.id);
                                upsertMembership({
                                  id: m.id,
                                  personId: m.personId,
                                  groupId: m.groupId,
                                  roleIds: nextRoles,
                                  memo: m.memo,
                                });
                              }}
                              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold border transition ${
                                hasRole
                                  ? 'text-white border-transparent'
                                  : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
                              } ${!allowed ? 'opacity-55 cursor-not-allowed' : ''}`}
                              style={hasRole ? { backgroundColor: rTag.color } : undefined}
                            >
                              {!allowed && <Lock size={10} />}
                              {hasRole ? '✓ ' : '+ '}
                              {rTag.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* 所属追加フォーム */}
            <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2.5">
              <span className="text-xs font-bold text-slate-700 block">
                {existing ? '＋ 新しい所属グループと役割を追加' : '初期所属グループと役割（任意）'}
              </span>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <select
                  value={selectedGroupId}
                  onChange={(e) => setSelectedGroupId(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="">-- 所属先グループを選択 --</option>
                  {sortGroupsHierarchically(currentBundle.groups).map((g) => (
                    <option key={g.id} value={g.id}>
                      {formatGroupHierarchyName(g, currentBundle.groups, { preferShortName: true })}
                      {g.kind === 'large' ? '（大グループ直接）' : ''}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="所属メモ (例: レビュー担当として兼務)"
                  value={membershipMemo}
                  onChange={(e) => setMembershipMemo(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>

              {selectedGroupId && (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold text-slate-600 block">
                    この所属先での役割（複数選択可）:
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {currentBundle.project.roleTags.map((tag) => {
                      const active = selectedGroupRoleIds.includes(tag.id);
                      const allowed = canAssignRoleTag(actor, tag, currentBundle, selectedGroupId);
                      return (
                        <button
                          key={tag.id}
                          type="button"
                          disabled={!allowed}
                          title={
                            !allowed
                              ? 'この役職ロールは管理者またはグループオーナーのみ付与できます'
                              : undefined
                          }
                          onClick={() => {
                            if (!allowed) return;
                            setSelectedGroupRoleIds((prev) => toggleInArray(prev, tag.id));
                          }}
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold border ${
                            active
                              ? 'text-white border-transparent'
                              : 'bg-slate-50 text-slate-600 border-slate-300'
                          } ${!allowed ? 'opacity-55 cursor-not-allowed' : ''}`}
                          style={active ? { backgroundColor: tag.color } : undefined}
                        >
                          {!allowed && <Lock size={10} />}
                          {active ? '✓ ' : '+ '}
                          {tag.name}
                        </button>
                      );
                    })}
                  </div>
                  {existing && (
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={handleAddOrUpdateMembership}
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 text-xs font-bold text-white hover:bg-indigo-700"
                      >
                        <Plus size={13} /> このグループ所属を追加
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* プロジェクト用メモ（公開プロジェクトでは公開されることを明示） */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700">
                プロジェクト用メモ（本人プロフィールのコメントとは別管理）
              </label>
            </div>
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-[11px] text-amber-900 flex items-center gap-1.5">
              <Eye size={13} className="text-amber-600 shrink-0" />
              <span>
                <strong>ご注意：</strong>
                このプロジェクト用メモは、公開プロジェクト（現在:{' '}
                {currentBundle.project.isPublic ? '公開中' : '非公開'}
                ）では閲覧者全員に公開されます。秘匿情報やメールアドレスは記入しないでください。
              </span>
            </div>
            <textarea
              rows={2}
              maxLength={1000}
              placeholder="プロジェクト内での担当範囲や補足メモを入力..."
              value={projectMemo}
              onChange={(e) => setProjectMemo(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs"
            />
          </div>

          {/* フッターボタン */}
          <div className="flex items-center justify-between border-t border-slate-200 pt-4">
            {existing && canDeletePersonCard(actor, existing, currentBundle, testUsers) ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                data-testid="open-delete-person-confirm-btn"
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100"
              >
                <Trash2 size={14} />{' '}
                {existing.linkedUid === actor.uid && !permissions.isEditor
                  ? '自分の人物カードを削除（退会）'
                  : '人物を削除'}
              </button>
            ) : existing && existing.linkedUid === currentBundle.project.ownerUid ? (
              <span className="text-[11px] font-semibold text-slate-400">
                ※プロジェクトオーナーの人物カードは削除できません
              </span>
            ) : existing &&
              permissions.isEditor &&
              !permissions.isAdmin &&
              getPersonPrivilegeRole(existing, currentBundle, testUsers) !== 'general' ? (
              <span className="text-[11px] font-semibold text-slate-400">
                ※管理者および他の編集者の人物カードは編集者からは削除できません
              </span>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                キャンセル
              </button>
              <button
                type="submit"
                className="rounded-xl bg-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-xs hover:bg-indigo-700"
              >
                保存する
              </button>
            </div>
          </div>
        </form>
      </div>

      {confirmDelete && existing && (
        <div
          className="fixed inset-0 z-60 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4"
          onClick={() => setConfirmDelete(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-person-confirm-title"
          >
            <div className="px-5 py-3.5 bg-rose-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle size={18} className="shrink-0" />
                <h3 id="delete-person-confirm-title" className="text-sm font-extrabold">
                  人物の削除確認
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded-lg p-1 text-rose-100 hover:bg-rose-700 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-sm font-bold text-slate-800">
                対象メンバー：「<span className="text-rose-700">{existing.displayName}</span>」
              </p>

              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 flex items-start gap-2.5 text-xs text-rose-900 leading-relaxed">
                <AlertTriangle size={18} className="shrink-0 mt-0.5 text-rose-600" />
                <div className="space-y-1.5">
                  <p className="font-semibold">
                    ユーザーに関するすべての情報（所属・ロール・関係線など）は削除されます。
                  </p>
                  <p className="text-sm font-extrabold text-rose-700">
                    本当に消しますか？
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  data-testid="cancel-delete-person-btn"
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  data-testid="confirm-delete-person-btn"
                  onClick={async () => {
                    await deletePersonWithCascade(existing.id);
                    setConfirmDelete(false);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700"
                >
                  <Trash2 size={14} /> 削除する
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showIconCropper && (
        <IconCropperModal
          title="未連携人物の仮アイコン設定 (128×128 WebP)"
          currentDataUrl={previewIconUrl}
          onSave={(res) => setTempIconData(res)}
          onClose={() => setShowIconCropper(false)}
        />
      )}
    </div>
  );
};

// ============================================================================
// 2. 大グループ・小グループ エディタモーダル（親変更・削除時の影響表示付き）
// ============================================================================
interface GroupEditorModalProps {
  groupId?: string | null;
  defaultParentId?: string | null;
  onClose: () => void;
}

export const GroupEditorModal: React.FC<GroupEditorModalProps> = ({
  groupId,
  defaultParentId = null,
  onClose,
}) => {
  const { currentBundle, actor, permissions, userProfiles, upsertGroup, deleteGroupWithCascade } =
    useAppState();

  const existing = groupId
    ? currentBundle?.groups.find((g) => g.id === groupId) || null
    : null;

  const [name, setName] = useState(existing?.name || '');
  const [shortName, setShortName] = useState(existing?.shortName || '');
  const [kind, setKind] = useState<'large' | 'small'>(
    existing ? existing.kind : defaultParentId ? 'small' : 'large'
  );
  const [parentGroupId, setParentGroupId] = useState<string | null>(
    existing ? existing.parentGroupId : defaultParentId
  );
  const [color, setColor] = useState(existing?.color || '#2563eb');
  const [description, setDescription] = useState(existing?.description || '');
  const [tags, setTags] = useState<string[]>(existing?.tags || []);
  const [groupLinks, setGroupLinks] = useState<GroupLink[]>(() => [
    ...(existing?.links ?? []),
    ...(existing?.memberLinks ?? []),
  ]);
  const [ownerUids, setOwnerUids] = useState<string[]>(existing?.ownerUids ?? []);
  const [googleCalendarId, setGoogleCalendarId] = useState<string>(
    existing?.googleCalendarId ?? ''
  );
  const [selectedOwnerCandidateUid, setSelectedOwnerCandidateUid] = useState('');
  const [avatarPreset, setAvatarPreset] = useState(existing?.avatarPreset || 'building');
  const [iconData, setIconData] = useState<{ dataUrl: string; byteSize: number } | null | undefined>(
    undefined
  );
  const [showIconCropper, setShowIconCropper] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!currentBundle) return null;

  const largeGroups = currentBundle.groups.filter(
    (g) => g.kind === 'large' && g.id !== existing?.id
  );

  // 親変更時の影響チェック
  const parentChangeCheck = existing
    ? validateAndAnalyzeGroupParentChange(
        existing,
        kind,
        kind === 'large' ? null : parentGroupId,
        currentBundle.groups,
        currentBundle.memberships
      )
    : null;

  // 削除時の影響チェック
  const deletionImpact = existing
    ? analyzeGroupDeletionImpact(
        existing.id,
        currentBundle.groups,
        currentBundle.memberships,
        currentBundle.relationships
      )
    : null;

  const existingIconUrl =
    existing?.iconId ? currentBundle.projectIcons[existing.iconId]?.dataUrl : null;
  const previewIconUrl = iconData === null ? null : iconData?.dataUrl ?? existingIconUrl;

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!name.trim()) {
      setErrorMsg('グループ名を入力してください。');
      return;
    }
    if (parentChangeCheck && !parentChangeCheck.valid) {
      setErrorMsg(parentChangeCheck.error || '親グループの設定が不正です。');
      return;
    }
    if (kind === 'small' && !parentGroupId) {
      setErrorMsg('小グループには親となる大グループを選択してください。');
      return;
    }

    try {
      const calCheck = normalizeGoogleCalendarId(googleCalendarId);
      if (!calCheck.valid) {
        setErrorMsg(calCheck.error || 'Googleカレンダーアドレスの形式が正しくありません。');
        return;
      }

      const publicLinks = groupLinks
        .filter((l) => l.visibility === 'public' && (l.label.trim() || l.url.trim()))
        .map((l) => ({ ...l, label: l.label.trim(), url: l.url.trim() }));
      const memberOnlyLinks = groupLinks
        .filter((l) => l.visibility === 'members_only' && (l.label.trim() || l.url.trim()))
        .map((l) => ({ ...l, label: l.label.trim(), url: l.url.trim() }));

      await upsertGroup(
        {
          id: existing ? existing.id : generateUnfathomableId('grp'),
          name: name.trim(),
          shortName: shortName.trim().slice(0, 16),
          kind,
          parentGroupId: kind === 'large' ? null : parentGroupId,
          color,
          description: description.trim(),
          tags,
          links: publicLinks,
          memberLinks: memberOnlyLinks,
          ownerUids,
          googleCalendarId: calCheck.calendarId,
          iconId: existing?.iconId || null,
          iconRevision: existing?.iconRevision || 0,
          avatarPreset,
          order: existing ? existing.order : currentBundle.groups.length,
        },
        iconData
      );
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92dvh] flex flex-col">
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between shrink-0">
          <h3 className="text-sm font-extrabold text-slate-800 flex items-center gap-2 min-w-0 truncate">
            <Building2 size={17} className="text-indigo-600 shrink-0" />
            <span className="truncate">
              {existing ? `グループの編集: ${existing.name}` : 'グループの新規作成（二階層管理）'}
            </span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-200 shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSaveGroup} className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-4">
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-7 space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  グループ名 <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  placeholder="例: プロダクト開発本部 / フロントエンド班"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">階層種別</label>
                  <select
                    value={kind}
                    disabled={!permissions.isAdmin && Boolean(existing)}
                    onChange={(e) => {
                      const nextK = e.target.value as 'large' | 'small';
                      setKind(nextK);
                      if (nextK === 'large') {
                        setParentGroupId(null);
                      } else if (!parentGroupId && largeGroups.length > 0) {
                        setParentGroupId(largeGroups[0].id);
                      }
                    }}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold disabled:bg-slate-100"
                  >
                    <option value="large">大グループ（親なし）</option>
                    <option value="small">小グループ（大グループ配下）</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    グループ略称（任意・選択枠用）
                  </label>
                  <input
                    type="text"
                    maxLength={16}
                    placeholder="例: 開発本部 / FE班"
                    value={shortName}
                    onChange={(e) => setShortName(e.target.value)}
                    data-testid="group-short-name-input"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              {kind === 'small' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    親の大グループ
                  </label>
                  <select
                    value={parentGroupId || ''}
                    disabled={!permissions.isAdmin && Boolean(existing)}
                    onChange={(e) => setParentGroupId(e.target.value || null)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-100"
                  >
                    <option value="">-- 選択 --</option>
                    {largeGroups.map((lg) => (
                      <option key={lg.id} value={lg.id}>
                        {lg.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="md:col-span-5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
              <div className="flex items-center gap-3">
                <AvatarBadge
                  name={name || 'G'}
                  color={color}
                  iconDataUrl={previewIconUrl}
                  preset={avatarPreset}
                  size="lg"
                  shape="rounded"
                />
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => setShowIconCropper(true)}
                    className="inline-flex items-center gap-1 rounded-lg bg-white border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <ImagePlus size={13} /> グループ画像設定
                  </button>
                  <select
                    value={avatarPreset}
                    onChange={(e) => setAvatarPreset(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    {AVATAR_PRESET_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* 親変更時の影響警告表示 */}
          {parentChangeCheck &&
            (!parentChangeCheck.valid || parentChangeCheck.warnings.length > 0) && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                <p className="font-bold flex items-center gap-1">
                  <AlertTriangle size={14} className="text-amber-600" />
                  階層・親グループ変更の影響確認
                </p>
                {parentChangeCheck.error && (
                  <p className="text-rose-700 font-semibold">{parentChangeCheck.error}</p>
                )}
                {parentChangeCheck.warnings.map((w, i) => (
                  <p key={i}>{w}</p>
                ))}
              </div>
            )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">表示色</label>
            <div className="flex items-center gap-2 flex-wrap">
              {COLOR_PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`w-6 h-6 rounded-full border-2 ${
                    color === c ? 'border-slate-900 scale-110' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">説明・活動紹介</label>
            <textarea
              rows={2}
              maxLength={500}
              placeholder="グループの活動内容や参加方法・歓迎する人などを記載できます"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs"
            />
          </div>

          {/* グループ外部リンク（Connpass / Slack / Discord / ポータル等・公開範囲付き） */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Link2 size={14} className="text-indigo-600" />
                グループ公式・コミュニティリンク（最大5件）
              </label>
              {groupLinks.length < 5 && (
                <button
                  type="button"
                  onClick={() =>
                    setGroupLinks((prev) => [
                      ...prev,
                      { label: '', url: 'https://', visibility: 'public' },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-white border border-slate-300 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                >
                  <Plus size={12} /> リンクを追加
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Connpass・ポータル等は「全員公開」、Slack/Discord招待リンク等は「ログインメンバー限定」に設定できます。
            </p>
            {groupLinks.map((link, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center bg-white p-2 rounded-lg border border-slate-200"
              >
                <div className="sm:col-span-3">
                  <input
                    type="text"
                    placeholder="例: Connpass / Slack"
                    maxLength={50}
                    value={link.label}
                    onChange={(e) => {
                      const val = e.target.value;
                      setGroupLinks((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, label: val } : item))
                      );
                    }}
                    className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                  />
                </div>
                <div className="sm:col-span-5">
                  <input
                    type="url"
                    placeholder="https://..."
                    value={link.url}
                    onChange={(e) => {
                      const val = e.target.value;
                      setGroupLinks((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, url: val } : item))
                      );
                    }}
                    className="w-full rounded border border-slate-300 px-2 py-1 text-xs font-mono"
                  />
                </div>
                <div className="flex items-center gap-1.5 sm:contents">
                  <div className="flex-1 sm:col-span-3">
                    <select
                      value={link.visibility}
                      onChange={(e) => {
                        const vis = e.target.value as 'public' | 'members_only';
                        setGroupLinks((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, visibility: vis } : item))
                        );
                      }}
                      className="w-full rounded border border-slate-300 px-1.5 py-1 text-[11px] font-semibold"
                    >
                      <option value="public">🌐 全員公開</option>
                      <option value="members_only">🔒 ログイン限定</option>
                    </select>
                  </div>
                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setGroupLinks((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1 text-rose-500 hover:bg-rose-50 rounded"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* 公開Googleカレンダー連携（任意・グループカレンダー画面に表示） */}
          {(() => {
            const calPreview = normalizeGoogleCalendarId(googleCalendarId);
            return (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <Calendar size={14} className="text-indigo-600" />
                  グループの公開Googleカレンダー設定（任意）
                </label>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Googleカレンダーの「カレンダーID（例: <code>xxxx@group.calendar.google.com</code>）」または埋め込みURLを貼り付けると、「グループカレンダー」タブに全員分の予定として統合表示されます（※Googleカレンダー側で「一般公開」をONにしてください）。
                </p>
                <input
                  type="text"
                  placeholder="例: xxxxxxxx@group.calendar.google.com または埋め込みURL"
                  value={googleCalendarId}
                  onChange={(e) => setGoogleCalendarId(e.target.value)}
                  data-testid="group-google-calendar-input"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
                />
                {googleCalendarId.trim() && (
                  calPreview.valid ? (
                    <div className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 break-all">
                      ✓ 認識されたカレンダーID: <span className="font-mono">{calPreview.calendarId}</span>
                    </div>
                  ) : (
                    <div className="text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                      {calPreview.error}
                    </div>
                  )
                )}
              </div>
            );
          })()}

          {/* グループオーナー管理（プロジェクト管理者のみ編集可能） */}
          {permissions.isAdmin && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between flex-wrap gap-1">
                <label className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                  <ShieldCheck size={14} className="text-indigo-600" />
                  グループオーナー設定（管理者専用）
                </label>
                <span className="text-[10px] text-indigo-700">
                  任命された人はこのグループの説明・リンク・役職ロールを編集できます
                </span>
              </div>

              <div className="flex gap-2">
                <select
                  value={selectedOwnerCandidateUid}
                  onChange={(e) => setSelectedOwnerCandidateUid(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">-- グループオーナーに追加するメンバーを選択 --</option>
                  {currentBundle.people
                    .filter((p) => p.linkedUid && !ownerUids.includes(p.linkedUid))
                    .map((p) => {
                      const prof = p.linkedUid ? userProfiles[p.linkedUid] : undefined;
                      const label =
                        prof && canReadUserProfile(actor, prof) && prof.displayName !== p.displayName
                          ? `${prof.displayName}（図上: ${p.displayName}）`
                          : p.displayName;
                      return (
                        <option key={p.linkedUid!} value={p.linkedUid!}>
                          {label}
                        </option>
                      );
                    })}
                </select>
                <button
                  type="button"
                  disabled={!selectedOwnerCandidateUid}
                  onClick={() => {
                    if (!selectedOwnerCandidateUid) return;
                    setOwnerUids((prev) =>
                      prev.includes(selectedOwnerCandidateUid)
                        ? prev
                        : [...prev, selectedOwnerCandidateUid]
                    );
                    setSelectedOwnerCandidateUid('');
                  }}
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  ＋ 追加
                </button>
              </div>

              {ownerUids.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {ownerUids.map((uid) => {
                    const p = currentBundle.people.find((x) => x.linkedUid === uid);
                    const prof = userProfiles[uid];
                    const label =
                      prof && canReadUserProfile(actor, prof)
                        ? prof.displayName
                        : p?.displayName || uid;
                    return (
                      <span
                        key={uid}
                        className="inline-flex items-center gap-1 rounded-full bg-white border border-indigo-200 px-2.5 py-0.5 text-xs font-bold text-indigo-800"
                      >
                        <Globe size={11} className="text-indigo-500" />
                        {label}
                        <button
                          type="button"
                          onClick={() => setOwnerUids((prev) => prev.filter((id) => id !== uid))}
                          className="ml-0.5 text-rose-500 hover:text-rose-700"
                          title="グループオーナー解除"
                        >
                          <X size={12} />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 削除確認（影響表示付き） */}
          {existing && confirmDelete && deletionImpact && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-xs text-rose-900 space-y-2">
              <p className="font-extrabold flex items-center gap-1.5 text-rose-800">
                <AlertTriangle size={15} />
                グループ「{existing.name}」の削除による影響確認
              </p>
              <ul className="list-disc list-inside space-y-1 text-[11px]">
                {deletionImpact.summaryMessages.map((msg, idx) => (
                  <li key={idx}>{msg}</li>
                ))}
              </ul>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="rounded-lg bg-white border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await deleteGroupWithCascade(existing.id);
                    onClose();
                  }}
                  className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-bold text-white hover:bg-rose-700"
                >
                  影響を確認して削除実行
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-slate-200 pt-4">
            {existing && permissions.isAdmin && !confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100"
              >
                <Trash2 size={14} /> グループを削除
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700"
              >
                キャンセル
              </button>
              <button
                type="submit"
                className="rounded-xl bg-indigo-600 px-5 py-2 text-xs font-bold text-white hover:bg-indigo-700"
              >
                保存する
              </button>
            </div>
          </div>
        </form>
      </div>

      {showIconCropper && (
        <IconCropperModal
          title="グループアイコン画像の設定 (128×128 WebP)"
          currentDataUrl={previewIconUrl}
          onSave={(res) => setIconData(res)}
          onClose={() => setShowIconCropper(false)}
        />
      )}
    </div>
  );
};

// ============================================================================
// 3. 関係線エディタモーダル（人物間・グループ間・人物とグループの所属以外の関係）
// ============================================================================
interface RelationshipEditorModalProps {
  relationshipId?: string | null;
  initialSource?: { kind: EntityKind; id: string };
  initialTarget?: { kind: EntityKind; id: string };
  initialSourceHandle?: HandleSide | null;
  initialTargetHandle?: HandleSide | null;
  onClose: () => void;
}

export const RelationshipEditorModal: React.FC<RelationshipEditorModalProps> = ({
  relationshipId,
  initialSource,
  initialTarget,
  initialSourceHandle = null,
  initialTargetHandle = null,
  onClose,
}) => {
  const { currentBundle, actor, permissions, upsertRelationship, deleteRelationship } =
    useAppState();

  const existing = relationshipId
    ? currentBundle?.relationships.find((r) => r.id === relationshipId) || null
    : null;

  const myLinkedPerson = currentBundle?.people.find(
    (p) => actor.uid && p.linkedUid === actor.uid
  );

  const defaultSourceKind = existing?.sourceKind || initialSource?.kind || 'person';
  const defaultSourceId =
    existing?.sourceId ||
    initialSource?.id ||
    (!permissions.isEditor && myLinkedPerson ? myLinkedPerson.id : '') ||
    currentBundle?.people[0]?.id ||
    currentBundle?.groups[0]?.id ||
    '';

  const defaultTargetKind = existing?.targetKind || initialTarget?.kind || 'person';
  const defaultTargetId =
    existing?.targetId ||
    initialTarget?.id ||
    currentBundle?.people[1]?.id ||
    currentBundle?.people[0]?.id ||
    '';

  const [sourceKind, setSourceKind] = useState<EntityKind>(defaultSourceKind);
  const [sourceId, setSourceId] = useState<string>(defaultSourceId);
  const [targetKind, setTargetKind] = useState<EntityKind>(defaultTargetKind);
  const [targetId, setTargetId] = useState<string>(defaultTargetId);
  const [sourceHandle, setSourceHandle] = useState<HandleSide | null>(
    existing?.sourceHandle ?? initialSourceHandle ?? null
  );
  const [targetHandle, setTargetHandle] = useState<HandleSide | null>(
    existing?.targetHandle ?? initialTargetHandle ?? null
  );
  const [label, setLabel] = useState(existing?.label || '');
  const [tagIds, setTagIds] = useState<string[]>(existing?.tagIds || []);
  const [direction, setDirection] = useState<RelationDirection>(existing?.direction || 'forward');
  const [color, setColor] = useState(existing?.color || '#4f46e5');
  const [lineStyle, setLineStyle] = useState<RelationLineStyle>(existing?.lineStyle || 'solid');
  const [memo, setMemo] = useState(existing?.memo || '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!currentBundle) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!label.trim()) {
      setErrorMsg('関係名を入力してください（例: 開発指示、テスト依頼、UI共有）。');
      return;
    }
    if (!sourceId || !targetId) {
      setErrorMsg('接続元と接続先の対象を選択してください。');
      return;
    }

    try {
      await upsertRelationship({
        id: existing ? existing.id : generateUnfathomableId('rel'),
        sourceKind,
        sourceId,
        targetKind,
        targetId,
        sourceHandle,
        targetHandle,
        label: label.trim(),
        tagIds,
        direction,
        color,
        lineStyle,
        memo: memo.trim(),
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92dvh] flex flex-col">
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between shrink-0">
          <h3 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
            <GitCommitHorizontal size={17} className="text-indigo-600" />
            {existing ? '関係線の編集' : '関係線の追加（同じ対象間に複数登録可）'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-200"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-4">
          {!permissions.isEditor && myLinkedPerson && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
              一般ログインユーザーは、自分自身の人物カード（<strong>{myLinkedPerson.displayName}</strong>）が「接続元」または「接続先」に含まれる関係線を作成・編集できます。
            </div>
          )}
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
              {errorMsg}
            </div>
          )}

          {/* 接続元と接続先（公開関係線はグループ関連のみ・人と人との公開関係線は撤廃） */}
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-2.5 text-[11px] text-indigo-900">
            公開の関係線はグループ同士（またはグループとの連携）用です。個人同士の関係メモは「つなぐ」で人物同士を結ぶか、相手のプロフィール内の「自分だけの関係性メモ」から非公開で登録できます。
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold text-slate-600">接続元 (From)</label>
              <select
                value={sourceKind}
                onChange={(e) => {
                  const k = e.target.value as EntityKind;
                  setSourceKind(k);
                  setSourceId(
                    k === 'person'
                      ? currentBundle.people[0]?.id || ''
                      : currentBundle.groups[0]?.id || ''
                  );
                  if (k === 'person' && targetKind === 'person') {
                    setTargetKind('group');
                    setTargetId(currentBundle.groups[0]?.id || '');
                  }
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="group">グループ</option>
                <option value="person">人物（グループとの連携のみ）</option>
              </select>
              <select
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold"
              >
                {sourceKind === 'person'
                  ? currentBundle.people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.displayName}
                      </option>
                    ))
                  : sortGroupsHierarchically(currentBundle.groups).map((g) => (
                      <option key={g.id} value={g.id}>
                        {formatGroupHierarchyName(g, currentBundle.groups, { preferShortName: true })}
                      </option>
                    ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold text-slate-600">接続先 (To)</label>
              <select
                value={targetKind}
                onChange={(e) => {
                  const k = e.target.value as EntityKind;
                  setTargetKind(k);
                  setTargetId(
                    k === 'person'
                      ? currentBundle.people[0]?.id || ''
                      : currentBundle.groups[0]?.id || ''
                  );
                  if (k === 'person' && sourceKind === 'person') {
                    setSourceKind('group');
                    setSourceId(currentBundle.groups[0]?.id || '');
                  }
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="group">グループ</option>
                {sourceKind !== 'person' && (
                  <option value="person">人物（グループとの連携のみ）</option>
                )}
              </select>
              <select
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold"
              >
                {targetKind === 'person'
                  ? currentBundle.people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.displayName}
                      </option>
                    ))
                  : sortGroupsHierarchically(currentBundle.groups).map((g) => (
                      <option key={g.id} value={g.id}>
                        {formatGroupHierarchyName(g, currentBundle.groups, { preferShortName: true })}
                      </option>
                    ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              関係名 <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              maxLength={80}
              placeholder="例: 開発指示 / デザイン依頼 / UI仕様共有 / テスト依頼"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">矢印の方向</label>
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as RelationDirection)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="forward">片方向 (From → To)</option>
                <option value="bidirectional">双方向 (From ↔ To)</option>
                <option value="none">矢印なし (―)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">線種</label>
              <select
                value={lineStyle}
                onChange={(e) => setLineStyle(e.target.value as RelationLineStyle)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="solid">実線</option>
                <option value="dashed">破線</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">線の色</label>
            <div className="flex items-center gap-2">
              {COLOR_PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`w-6 h-6 rounded-full border-2 ${
                    color === c ? 'border-slate-900 scale-110' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">メモ</label>
            <input
              type="text"
              maxLength={500}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          <div className="flex items-center justify-between border-t border-slate-200 pt-4">
            {existing && canManageRelationship(actor, existing, currentBundle) ? (
              <button
                type="button"
                onClick={async () => {
                  await deleteRelationship(existing.id);
                  onClose();
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100"
              >
                <Trash2 size={14} /> 削除
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700"
              >
                キャンセル
              </button>
              <button
                type="submit"
                className="rounded-xl bg-indigo-600 px-5 py-2 text-xs font-bold text-white hover:bg-indigo-700"
              >
                保存する
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 4. グループ所属・ロール クイック編集モーダル（グループ所属線ON時の接続・ダブルクリック用）
// ============================================================================
interface MembershipQuickEditorModalProps {
  membershipId?: string | null;
  personId: string;
  groupId: string;
  onClose: () => void;
}

export const MembershipQuickEditorModal: React.FC<MembershipQuickEditorModalProps> = ({
  membershipId,
  personId,
  groupId,
  onClose,
}) => {
  const { currentBundle, actor, upsertMembership, deleteMembership } = useAppState();
  const existing = currentBundle?.memberships.find(
    (m) => (membershipId && m.id === membershipId) || (m.personId === personId && m.groupId === groupId)
  );
  const person = currentBundle?.people.find((p) => p.id === personId);
  const group = currentBundle?.groups.find((g) => g.id === groupId);

  const [roleIds, setRoleIds] = useState<string[]>(existing?.roleIds ?? []);
  const [memo, setMemo] = useState(existing?.memo ?? '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!currentBundle || !person || !group) return null;

  const toggleRole = (rid: string) =>
    setRoleIds((prev) => (prev.includes(rid) ? prev.filter((x) => x !== rid) : [...prev, rid]));

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await upsertMembership({
        id: existing ? existing.id : generateUnfathomableId('mem'),
        personId: person.id,
        groupId: group.id,
        roleIds,
        memo: memo.trim(),
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between shrink-0">
          <h3 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
            <Building2 size={16} className="text-indigo-600" />
            {existing ? 'グループ所属・ロールの編集' : 'グループへの所属を追加'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-200"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
              {errorMsg}
            </div>
          )}

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1 text-xs">
            <div className="font-bold text-slate-800">
              人物：<span className="text-indigo-700">{person.displayName}</span>
            </div>
            <div className="font-bold text-slate-800">
              所属先：
              <span style={{ color: group.color }}>
                {formatGroupHierarchyName(group, currentBundle.groups)}
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700">
              このグループでの役割（複数選択可）
            </label>
            <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
              {currentBundle.project.roleTags.map((tag) => {
                const selected = roleIds.includes(tag.id);
                const allowed = canAssignRoleTag(actor, tag, currentBundle, group.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    disabled={!allowed}
                    title={
                      !allowed
                        ? 'この役職ロールは管理者またはグループオーナーのみ付与・解除できます'
                        : undefined
                    }
                    onClick={() => {
                      if (!allowed) return;
                      toggleRole(tag.id);
                    }}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold border transition ${
                      selected
                        ? 'text-white border-transparent'
                        : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                    } ${!allowed ? 'opacity-55 cursor-not-allowed' : ''}`}
                    style={selected ? { backgroundColor: tag.color } : undefined}
                  >
                    {!allowed && <Lock size={10} />}
                    {selected ? '✓ ' : '+ '}
                    {tag.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">所属メモ（任意）</label>
            <input
              type="text"
              maxLength={200}
              placeholder="例: 勉強会企画サポート"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-200">
            {existing ? (
              <button
                type="button"
                onClick={async () => {
                  await deleteMembership(existing.id);
                  onClose();
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
              >
                <Trash2 size={13} /> 所属を解除
              </button>
            ) : (
              <div />
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700"
              >
                キャンセル
              </button>
              <button
                type="submit"
                data-testid="save-quick-membership-btn"
                className="rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
              >
                {existing ? '更新する' : '所属を追加'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
