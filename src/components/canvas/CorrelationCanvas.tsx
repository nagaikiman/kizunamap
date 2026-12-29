import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  ConnectionMode,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { toPng } from 'html-to-image';
import {
  Calendar,
  Camera,
  Copy,
  Filter,
  GitBranch,
  LayoutGrid,
  LayoutList,
  Link2,
  MousePointerClick,
  Network,
  Plus,
  Redo2,
  Sparkles,
  Trash2,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import { useAppState } from '../../context/AppStateContext';
import type {
  DiagramViewMode,
  EntityKind,
  HandleSide,
  NodeDisplayStyle,
} from '../../types/domain';
import {
  calculateGroupMemberCounts,
  formatGroupHierarchyName,
  sortGroupsHierarchically,
} from '../../utils/groupRules';
import {
  computeAutoLayoutPositions,
  computeNestedGroupLayout,
  resolveRectPushoutCollisions,
  type LayoutRect,
} from '../../utils/layoutEngine';
import {
  canEditPersonCard,
  canManageRelationship,
  resolvePersonView,
} from '../../utils/securityGuards';
import {
  GroupFlowNode,
  PersonFlowNode,
  ScopedPersonFlowNode,
} from './CustomNodes';
import { SmartRelationshipEdge } from './SmartRelationshipEdge';
import { GroupCalendarView } from './GroupCalendarView';

const nodeTypes = {
  personNode: PersonFlowNode,
  scopedPersonNode: ScopedPersonFlowNode,
  groupNode: GroupFlowNode,
};

const edgeTypes = {
  smartRelation: SmartRelationshipEdge,
};

function normalizeHandleSide(raw?: string | null): HandleSide | null {
  if (raw === 'top' || raw === 'right' || raw === 'bottom' || raw === 'left') {
    return raw;
  }
  return null;
}

/**
 * 関係線の始点・終点の結合場所（上・右・下・左）を決定するヘルパー
 * - ユーザーが明示的に指定・ドラッグ付け替えした sourceHandle / targetHandle があればそれを最優先
 * - 未設定の場合は2つのカードの相対位置（上下左右の向き）から最短で向かい合う辺を自動選択（カード裏を貫通しないようにする）
 */
function resolveBestHandles(
  sKey: string,
  tKey: string,
  explicitSource: HandleSide | null | undefined,
  explicitTarget: HandleSide | null | undefined,
  allNodes: Node[]
): { sourceHandle: HandleSide; targetHandle: HandleSide } {
  const sExplicit = normalizeHandleSide(explicitSource);
  const tExplicit = normalizeHandleSide(explicitTarget);
  if (sExplicit && tExplicit) {
    return { sourceHandle: sExplicit, targetHandle: tExplicit };
  }

  const nodeMap = new Map(allNodes.map((n) => [n.id, n]));
  const getAbsCenter = (nodeId: string): { x: number; y: number } => {
    const n = nodeMap.get(nodeId);
    if (!n) return { x: 0, y: 0 };
    let x = n.position.x;
    let y = n.position.y;
    let currParentId = n.parentId;
    while (currParentId) {
      const p = nodeMap.get(currParentId);
      if (!p) break;
      x += p.position.x;
      y += p.position.y;
      currParentId = p.parentId;
    }
    const w = (n.style?.width as number) || (n.data?.width as number) || 320;
    const h = (n.style?.height as number) || (n.data?.height as number) || 140;
    return { x: x + w / 2, y: y + h / 2 };
  };

  const sc = getAbsCenter(sKey);
  const tc = getAbsCenter(tKey);
  const dx = tc.x - sc.x;
  const dy = tc.y - sc.y;

  let autoSource: HandleSide;
  let autoTarget: HandleSide;
  if (Math.abs(dx) > Math.abs(dy) * 1.35) {
    autoSource = dx >= 0 ? 'right' : 'left';
    autoTarget = dx >= 0 ? 'left' : 'right';
  } else {
    autoSource = dy >= 0 ? 'bottom' : 'top';
    autoTarget = dy >= 0 ? 'top' : 'bottom';
  }

  return {
    sourceHandle: sExplicit || autoSource,
    targetHandle: tExplicit || autoTarget,
  };
}

function formatPrivateNoteEdgeLabel(note: { memo: string; tags: string[] }): string {
  const raw = note.memo.trim() || (note.tags[0] ? `#${note.tags[0]}` : '自分メモ');
  const chars = Array.from(raw);
  const head = chars.length > 10 ? `${chars.slice(0, 10).join('')}…` : raw;
  return `🔒 ${head}`;
}

interface CorrelationCanvasProps {
  selectedEntityKey: string | null; // "person:{id}" | "group:{id}" | "rel:{id}"
  onSelectEntityKey: (key: string | null) => void;
  onOpenPersonProfile: (personId: string) => void;
  onOpenPrivateNoteEditor: (
    targetPersonId: string,
    handles?: { sourceHandle?: HandleSide | null; targetHandle?: HandleSide | null }
  ) => void;
  onOpenMembershipQuickEditor: (
    membershipId: string | null,
    personId: string,
    groupId: string
  ) => void;
  onOpenGroupDetail: (groupId: string) => void;
  onOpenGroupEditor?: (groupId: string) => void;
  onOpenRelationshipEditor: (
    relId?: string | null,
    src?: { kind: EntityKind; id: string },
    tgt?: { kind: EntityKind; id: string },
    srcHandle?: HandleSide | null,
    tgtHandle?: HandleSide | null
  ) => void;
  searchQuery: string;
}

export const CorrelationCanvas: React.FC<CorrelationCanvasProps> = ({
  selectedEntityKey,
  onSelectEntityKey,
  onOpenPersonProfile,
  onOpenPrivateNoteEditor,
  onOpenMembershipQuickEditor,
  onOpenGroupDetail,
  onOpenGroupEditor,
  onOpenRelationshipEditor,
  searchQuery,
}) => {
  const {
    currentBundle,
    activeDiagram,
    setActiveDiagramId,
    actor,
    permissions,
    userProfiles,
    profileIcons,
    myPrivateNotes,
    savePrivatePersonNote,
    createDiagram,
    duplicateDiagram,
    updateDiagram,
    deleteDiagram,
    updateNodePosition,
    updateMultipleNodePositions,
    toggleGroupCollapse,
    moveOrCopyMembershipByDrag,
    upsertRelationship,
    canUndo,
    canRedo,
    undoLastAction,
    redoLastAction,
  } = useAppState();

  const canvasWrapperRef = useRef<HTMLDivElement | null>(null);
  const lastEdgeTapRef = useRef<{ edgeId: string; time: number }>({ edgeId: '', time: 0 });
  const [interactionMode, setInteractionMode] = useState<'move' | 'connect'>('move');
  const [confirmDeleteDiagId, setConfirmDeleteDiagId] = useState<string | null>(null);
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [isExportingPng, setIsExportingPng] = useState(false);
  const [showFilterPanel, setShowFilterPanel] = useState(false);

  // ドラッグ中のグループ枠ハイライト状態（移動 or Ctrl/右ドラッグによるコピー追加）
  const [dragHoverGroupId, setDragHoverGroupId] = useState<string | null>(null);
  const [dragIsCopyMode, setDragIsCopyMode] = useState<boolean>(false);
  const [dragFeedbackToast, setDragFeedbackToast] = useState<string | null>(null);

  // 図タイトル編集ステート（タブダブルクリック時用）
  const [diagramTitleDraft, setDiagramTitleDraft] = useState(activeDiagram?.name || '');

  useEffect(() => {
    setDiagramTitleDraft(activeDiagram?.name || '');
    setEditingTabId(null);
  }, [activeDiagram?.id, activeDiagram?.name]);

  const groupMemberCounts = useMemo(() => {
    if (!currentBundle) return {};
    return calculateGroupMemberCounts(
      currentBundle.groups,
      currentBundle.memberships,
      currentBundle.people
    );
  }, [currentBundle]);

  // ドラッグ・リサイズ中のインプレース押し出し用Ref（React stateで全ノード再構築しないことで点滅を完全防止）
  const setNodesRef = useRef<React.Dispatch<React.SetStateAction<Node[]>> | null>(null);
  const dragSnapshotRef = useRef<Map<
    string,
    { x: number; y: number; width?: number; height?: number }
  > | null>(null);
  const pushoutRafRef = useRef<number | null>(null);
  const pendingPushoutRef = useRef<{
    groupId: string;
    box: { x: number; y: number; width: number; height: number };
  } | null>(null);

  useEffect(() => {
    return () => {
      if (pushoutRafRef.current !== null) {
        cancelAnimationFrame(pushoutRafRef.current);
      }
    };
  }, []);

  // グループ枠のサイズ変更＆周囲ノードの自動押し出し計算（枠かぶらせ攻撃・未所属ユーザー重なり対策）
  const computeResizePushoutUpdates = useCallback(
    (
      groupId: string,
      box: { x: number; y: number; width: number; height: number }
    ): Record<string, { x: number; y: number }> => {
      if (!activeDiagram || !currentBundle) return {};
      const targetGroup = currentBundle.groups.find((g) => g.id === groupId);
      if (!targetGroup) return {};

      const basePositions = activeDiagram.nodePositions;
      const viewMode = activeDiagram.viewMode === 'groups' ? 'groups' : 'mixed';
      const nestedPlan = computeNestedGroupLayout(
        viewMode,
        currentBundle.groups,
        currentBundle.people,
        currentBundle.memberships,
        activeDiagram.collapsedGroupIds
      );

      const clampedW = Math.max(150, Math.min(2600, Math.round(box.width)));
      const clampedH = Math.max(80, Math.min(2000, Math.round(box.height)));
      const nextX = Math.round(box.x);
      const nextY = Math.round(box.y);

      const updates: Record<string, { x: number; y: number }> = {
        [`group:${groupId}`]: {
          x: targetGroup.kind === 'small' ? Math.max(16, nextX) : nextX,
          y: targetGroup.kind === 'small' ? Math.max(46, nextY) : nextY,
        },
        [`size:group:${groupId}`]: { x: clampedW, y: clampedH },
      };

      const largeGroups = currentBundle.groups.filter((g) => g.kind === 'large');
      const smallGroups = currentBundle.groups.filter((g) => g.kind === 'small');

      // 小グループのリサイズ：同親内の兄弟小グループ＆親直下メンバーを外側へ押し出し、親枠も必要に応じて自動拡張
      if (targetGroup.kind === 'small' && targetGroup.parentGroupId) {
        const parentId = targetGroup.parentGroupId;
        const siblingSmalls = smallGroups.filter((sg) => sg.parentGroupId === parentId);
        const parentDirectMems = currentBundle.memberships.filter((m) => m.groupId === parentId);

        const innerRects: LayoutRect[] = [];
        for (const sg of siblingSmalls) {
          const baseBox = nestedPlan.smallGroupBoxes[sg.id] || {
            width: 240,
            height: 150,
            defaultRelativePos: { x: 24, y: 56 },
          };
          if (sg.id === groupId) {
            innerRects.push({
              key: `group:${sg.id}`,
              x: Math.max(16, nextX),
              y: Math.max(46, nextY),
              width: clampedW,
              height: clampedH,
            });
          } else {
            const p = basePositions[`group:${sg.id}`] || baseBox.defaultRelativePos;
            const sz = basePositions[`size:group:${sg.id}`];
            innerRects.push({
              key: `group:${sg.id}`,
              x: Math.max(16, p.x),
              y: Math.max(46, p.y),
              width: sz?.x ?? baseBox.width,
              height: sz?.y ?? baseBox.height,
            });
          }
        }
        if (viewMode === 'mixed') {
          for (const m of parentDirectMems) {
            const mKey = `mem:${m.id}`;
            const p = basePositions[mKey] || nestedPlan.membershipRelativePositions[mKey] || { x: 28, y: 56 };
            innerRects.push({
              key: mKey,
              x: Math.max(16, p.x),
              y: Math.max(46, p.y),
              width: 204,
              height: 108,
            });
          }
        }

        const innerPush = resolveRectPushoutCollisions(innerRects, `group:${groupId}`, {
          gap: 20,
          minX: 16,
          minY: 46,
        });
        Object.assign(updates, innerPush);

        // 押し出し後に親大グループの必要サイズを算出し、他の大グループ・未所属ユーザーとも重ならないよう押し出す
        let reqParentW =
          basePositions[`size:group:${parentId}`]?.x ??
          nestedPlan.largeGroupBoxes[parentId]?.width ??
          420;
        let reqParentH =
          basePositions[`size:group:${parentId}`]?.y ??
          nestedPlan.largeGroupBoxes[parentId]?.height ??
          320;
        for (const r of innerRects) {
          const pos = updates[r.key] || { x: r.x, y: r.y };
          reqParentW = Math.max(reqParentW, pos.x + r.width + 24);
          reqParentH = Math.max(reqParentH, pos.y + r.height + 24);
        }
        updates[`size:group:${parentId}`] = { x: Math.round(reqParentW), y: Math.round(reqParentH) };

        const outerRects: LayoutRect[] = [];
        for (const lg of largeGroups) {
          const baseBox = nestedPlan.largeGroupBoxes[lg.id] || {
            width: 420,
            height: 320,
            defaultRelativePos: { x: 40, y: 40 },
          };
          const p = basePositions[`group:${lg.id}`] || baseBox.defaultRelativePos;
          const sz =
            lg.id === parentId
              ? { x: reqParentW, y: reqParentH }
              : basePositions[`size:group:${lg.id}`] || { x: baseBox.width, y: baseBox.height };
          outerRects.push({
            key: `group:${lg.id}`,
            x: p.x,
            y: p.y,
            width: sz.x,
            height: sz.y,
          });
        }
        const affiliatedIds = new Set(currentBundle.memberships.map((m) => m.personId));
        for (const per of currentBundle.people) {
          if (affiliatedIds.has(per.id)) continue;
          const uKey = `unaffiliated:${per.id}`;
          const p = basePositions[uKey] || nestedPlan.unaffiliatedPositions[uKey] || { x: 80, y: 520 };
          outerRects.push({ key: uKey, x: p.x, y: p.y, width: 196, height: 86 });
        }
        const outerPush = resolveRectPushoutCollisions(outerRects, `group:${parentId}`, {
          gap: 28,
        });
        Object.assign(updates, outerPush);
        return updates;
      }

      // 大グループのリサイズ：他の大グループおよび未所属ユーザーを重ならないよう外側へ押し出す
      const outerRects: LayoutRect[] = [];
      for (const lg of largeGroups) {
        const baseBox = nestedPlan.largeGroupBoxes[lg.id] || {
          width: 420,
          height: 320,
          defaultRelativePos: { x: 40, y: 40 },
        };
        if (lg.id === groupId) {
          outerRects.push({
            key: `group:${lg.id}`,
            x: nextX,
            y: nextY,
            width: clampedW,
            height: clampedH,
          });
        } else {
          const p = basePositions[`group:${lg.id}`] || baseBox.defaultRelativePos;
          const sz = basePositions[`size:group:${lg.id}`];
          outerRects.push({
            key: `group:${lg.id}`,
            x: p.x,
            y: p.y,
            width: sz?.x ?? baseBox.width,
            height: sz?.y ?? baseBox.height,
          });
        }
      }
      const affiliatedIds = new Set(currentBundle.memberships.map((m) => m.personId));
      for (const per of currentBundle.people) {
        if (affiliatedIds.has(per.id)) continue;
        const uKey = `unaffiliated:${per.id}`;
        const p = basePositions[uKey] || nestedPlan.unaffiliatedPositions[uKey] || { x: 80, y: 520 };
        outerRects.push({ key: uKey, x: p.x, y: p.y, width: 196, height: 86 });
      }

      const outerPush = resolveRectPushoutCollisions(outerRects, `group:${groupId}`, {
        gap: 28,
      });
      Object.assign(updates, outerPush);
      return updates;
    },
    [activeDiagram, currentBundle]
  );

  // ドラッグ・リサイズ中に「影響を受ける他ノードのみ」をインプレース更新（ドラッグ中ノードやmeasuredを壊さないため点滅ゼロ）
  const scheduleInPlacePushout = useCallback(
    (groupId: string, box: { x: number; y: number; width: number; height: number }) => {
      pendingPushoutRef.current = { groupId, box };
      if (pushoutRafRef.current !== null) return;
      pushoutRafRef.current = requestAnimationFrame(() => {
        pushoutRafRef.current = null;
        const pending = pendingPushoutRef.current;
        const applySetNodes = setNodesRef.current;
        if (!pending || !applySetNodes) return;

        const updates = computeResizePushoutUpdates(pending.groupId, pending.box);
        const activeNodeId = `group:${pending.groupId}`;

        applySetNodes((prev) => {
          if (!dragSnapshotRef.current) {
            const snap = new Map<string, { x: number; y: number; width?: number; height?: number }>();
            for (const item of prev) {
              snap.set(item.id, {
                x: item.position.x,
                y: item.position.y,
                width: typeof item.style?.width === 'number' ? item.style.width : undefined,
                height: typeof item.style?.height === 'number' ? item.style.height : undefined,
              });
            }
            dragSnapshotRef.current = snap;
          }
          const snapshot = dragSnapshotRef.current;
          let changed = false;

          const nextNodes = prev.map((n) => {
            // 操作中（ドラッグ・リサイズ中）のノード本体は ReactFlow 側に任せて絶対に上書きしない
            if (n.id === activeNodeId) return n;

            const base = snapshot.get(n.id);
            const pushedPos = updates[n.id];
            const pushedSize = updates[`size:${n.id}`];

            const targetX = pushedPos ? pushedPos.x : base?.x ?? n.position.x;
            const targetY = pushedPos ? pushedPos.y : base?.y ?? n.position.y;
            const currentW = typeof n.style?.width === 'number' ? n.style.width : undefined;
            const currentH = typeof n.style?.height === 'number' ? n.style.height : undefined;
            const targetW = pushedSize ? pushedSize.x : base?.width ?? currentW;
            const targetH = pushedSize ? pushedSize.y : base?.height ?? currentH;

            const posChanged = targetX !== n.position.x || targetY !== n.position.y;
            const sizeChanged = targetW !== currentW || targetH !== currentH;
            if (!posChanged && !sizeChanged) return n;

            changed = true;
            return {
              ...n,
              ...(posChanged ? { position: { x: targetX, y: targetY } } : {}),
              ...(sizeChanged
                ? { style: { ...n.style, width: targetW, height: targetH } }
                : {}),
            };
          });

          return changed ? nextNodes : prev;
        });
      });
    },
    [computeResizePushoutUpdates]
  );

  const handleResizingGroup = useCallback(
    (groupId: string, box: { x: number; y: number; width: number; height: number }) => {
      if (!activeDiagram || !permissions.isEditor) return;
      scheduleInPlacePushout(groupId, box);
    },
    [activeDiagram, permissions.isEditor, scheduleInPlacePushout]
  );

  const handleResizeGroup = useCallback(
    (groupId: string, box: { x: number; y: number; width: number; height: number }) => {
      if (!activeDiagram || !permissions.isEditor) return;
      if (pushoutRafRef.current !== null) {
        cancelAnimationFrame(pushoutRafRef.current);
        pushoutRafRef.current = null;
      }
      pendingPushoutRef.current = null;
      dragSnapshotRef.current = null;
      const updates = computeResizePushoutUpdates(groupId, box);
      if (Object.keys(updates).length > 0) {
        void updateMultipleNodePositions(activeDiagram.id, updates);
      }
    },
    [activeDiagram, computeResizePushoutUpdates, permissions.isEditor, updateMultipleNodePositions]
  );

  // 選択対象に関連するエンティティの算出
  const connectedEntityKeys = useMemo(() => {
    const set = new Set<string>();
    if (!selectedEntityKey || !currentBundle) return set;
    set.add(selectedEntityKey);

    // 関係線が選択されている場合は、その接続元・接続先エンティティも関連に含める
    if (selectedEntityKey.startsWith('rel:')) {
      const rid = selectedEntityKey.replace('rel:', '');
      const rel = currentBundle.relationships.find((r) => r.id === rid);
      if (rel) {
        set.add(`${rel.sourceKind}:${rel.sourceId}`);
        set.add(`${rel.targetKind}:${rel.targetId}`);
      }
    }

    // 大グループまたは小グループ選択時は親子グループも関連に含める（親コンテナの半透明化で子が薄くなるのを防ぐ）
    if (selectedEntityKey.startsWith('group:')) {
      const gid = selectedEntityKey.replace('group:', '');
      const grp = currentBundle.groups.find((g) => g.id === gid);
      if (grp?.parentGroupId) {
        set.add(`group:${grp.parentGroupId}`);
      }
      for (const child of currentBundle.groups) {
        if (child.parentGroupId === gid) {
          set.add(`group:${child.id}`);
        }
      }
    }

    for (const rel of currentBundle.relationships) {
      const sKey = `${rel.sourceKind}:${rel.sourceId}`;
      const tKey = `${rel.targetKind}:${rel.targetId}`;
      if (sKey === selectedEntityKey) set.add(tKey);
      if (tKey === selectedEntityKey) set.add(sKey);
    }

    for (const mem of currentBundle.memberships) {
      const pKey = `person:${mem.personId}`;
      const gKey = `group:${mem.groupId}`;
      if (pKey === selectedEntityKey) {
        set.add(gKey);
        const grp = currentBundle.groups.find((g) => g.id === mem.groupId);
        if (grp?.parentGroupId) {
          set.add(`group:${grp.parentGroupId}`);
        }
      }
      if (gKey === selectedEntityKey) set.add(pKey);
    }

    // 選択されたエンティティと関係線で結ばれたグループに親グループがある場合も親枠を薄くしない
    for (const key of Array.from(set)) {
      if (key.startsWith('group:')) {
        const gid = key.replace('group:', '');
        const grp = currentBundle.groups.find((g) => g.id === gid);
        if (grp?.parentGroupId) {
          set.add(`group:${grp.parentGroupId}`);
        }
      }
    }

    return set;
  }, [currentBundle, selectedEntityKey]);

  // ==========================================================================
  // 3つの表示モード別のノード・エッジ生成
  // - mixed : 初期画面（所属中心）— 大グループ枠の中に小グループ枠と直下ユーザーが入る入れ子構造、名前の下にここでのロール表示、関係線はラベルなし
  // - people: 人物図（人中心）— 人名の右脇に所属グループ＋ロールをずらっと表示、関係線は文字ラベルあり
  // - groups: グループ図（グループ中心）— 大グループ枠の中に小グループ枠が入る入れ子構造、枠内に所属人名＋ロールをずらっと内蔵表示、グループ関係線は文字ラベルあり
  // ==========================================================================
  const { computedNodes, computedEdges } = useMemo(() => {
    if (!currentBundle || !activeDiagram) {
      return { computedNodes: [] as Node[], computedEdges: [] as Edge[] };
    }
    const bundle = currentBundle;

    const viewMode = activeDiagram.viewMode;
    if (viewMode === 'calendar') {
      return { computedNodes: [] as Node[], computedEdges: [] as Edge[] };
    }
    const nodeStyle = activeDiagram.nodeStyle;
    const collapsedSet = new Set(activeDiagram.collapsedGroupIds);
    const fc = activeDiagram.filterConfig;
    // グループ・ロール・スキル・関係タグの複数選択フィルタ（カテゴリ内はOR、カテゴリ間はAND）
    const focusedGroupIds = new Set<string>(
      fc?.selectedGroupIds && fc.selectedGroupIds.length > 0
        ? fc.selectedGroupIds
        : fc?.focusedGroupId
        ? [fc.focusedGroupId]
        : []
    );
    const hasFocusedGroup = focusedGroupIds.size > 0;
    const roleSel = new Set(fc?.selectedRoleIds ?? []);
    const skillSel = new Set(fc?.selectedSkillIds ?? []);
    const interestSel = new Set(fc?.selectedInterestIds ?? []);
    const relTagSel = new Set(fc?.selectedRelationTagIds ?? []);
    const myPersonForNotes = bundle.people.find((p) => actor.uid && p.linkedUid === actor.uid) || null;
    const effectivePositions = activeDiagram.nodePositions;
    const relPassesTag = (rel: { tagIds: string[] }): boolean =>
      relTagSel.size === 0 || rel.tagIds.some((t) => relTagSel.has(t));
    const personPassesAttr = (person: {
      id: string;
      globalRoleIds: string[];
      skillIds: string[];
      interestIds?: string[];
    }): boolean => {
      if (roleSel.size > 0) {
        const roleIds = new Set<string>(person.globalRoleIds);
        for (const m of bundle.memberships) {
          if (m.personId === person.id) m.roleIds.forEach((r) => roleIds.add(r));
        }
        if (![...roleIds].some((r) => roleSel.has(r))) return false;
      }
      if (skillSel.size > 0 && !person.skillIds.some((s) => skillSel.has(s))) return false;
      if (interestSel.size > 0 && !(person.interestIds ?? []).some((i) => interestSel.has(i))) {
        return false;
      }
      if (relTagSel.size > 0) {
        const linked = bundle.relationships.some(
          (r) =>
            relPassesTag(r) &&
            ((r.sourceKind === 'person' && r.sourceId === person.id) ||
              (r.targetKind === 'person' && r.targetId === person.id))
        );
        if (!linked) return false;
      }
      return true;
    };
    const q = searchQuery.trim().toLowerCase();
    // 結合点（4辺の青い点）は「つなぐ（関係線作成）」モード時または関係線選択時のみ表示し、「移動 / 所属ドラッグ」時およびPNG出力時は非表示にする
    const showHandles =
      !isExportingPng &&
      (interactionMode === 'connect' || Boolean(selectedEntityKey?.startsWith('rel:')));

    const nodes: Node[] = [];
    const edges: Edge[] = [];

    // ------------------------------------------------------------------------
    // モード1 & 3: 初期画面（所属中心 / mixed）および グループ図（グループ中心 / groups）
    // ------------------------------------------------------------------------
    if (viewMode === 'mixed' || viewMode === 'groups') {
      const nestedPlan = computeNestedGroupLayout(
        viewMode,
        currentBundle.groups,
        currentBundle.people,
        currentBundle.memberships,
        activeDiagram.collapsedGroupIds
      );

      // 小グループと直下メンバーが親枠の外へはみ出ていた場合に親枠を自動拡張するため、実効座標を先に解決
      const resolvedSmallPos: Record<string, { x: number; y: number; width: number; height: number }> = {};
      const resolvedMemPos: Record<string, { x: number; y: number }> = {};

      for (const mem of currentBundle.memberships) {
        const memKey = `mem:${mem.id}`;
        const saved = effectivePositions[memKey];
        const fallback = nestedPlan.membershipRelativePositions[memKey] || { x: 28, y: 56 };
        resolvedMemPos[mem.id] = {
          x: Math.max(16, saved?.x ?? fallback.x),
          y: Math.max(46, saved?.y ?? fallback.y),
        };
      }

      // 小グループの実効サイズ（内部メンバーの座標を包含するよう自動調整）
      const smallGroups = currentBundle.groups.filter((g) => g.kind === 'small');
      for (const sg of smallGroups) {
        const baseBox = nestedPlan.smallGroupBoxes[sg.id] || {
          width: 240,
          height: 150,
          defaultRelativePos: { x: 24, y: 56 },
        };
        const savedSgPos = effectivePositions[`group:${sg.id}`];
        const relX = Math.max(16, savedSgPos?.x ?? baseBox.defaultRelativePos.x);
        const relY = Math.max(46, savedSgPos?.y ?? baseBox.defaultRelativePos.y);

        let w = effectivePositions[`size:group:${sg.id}`]?.x ?? baseBox.width;
        let h = effectivePositions[`size:group:${sg.id}`]?.y ?? baseBox.height;

        if (viewMode === 'mixed') {
          const sgMems = currentBundle.memberships.filter((m) => m.groupId === sg.id);
          for (const m of sgMems) {
            const mp = resolvedMemPos[m.id];
            if (mp) {
              w = Math.max(w, mp.x + 214);
              h = Math.max(h, mp.y + 114);
            }
          }
        }

        resolvedSmallPos[sg.id] = { x: relX, y: relY, width: w, height: h };
      }

      // A. 大グループ枠ノード（最背面・親コンテナ）
      const largeGroups = currentBundle.groups.filter((g) => g.kind === 'large');
      for (const lg of largeGroups) {
        if (hasFocusedGroup && !focusedGroupIds.has(lg.id)) {
          const isParentOfFocused = smallGroups.some(
            (sg) => focusedGroupIds.has(sg.id) && sg.parentGroupId === lg.id
          );
          if (!isParentOfFocused) continue;
        }

        const baseBox = nestedPlan.largeGroupBoxes[lg.id] || {
          width: 420,
          height: 320,
          defaultRelativePos: { x: 40, y: 40 },
        };
        const pos = effectivePositions[`group:${lg.id}`] || baseBox.defaultRelativePos;

        let lgWidth = effectivePositions[`size:group:${lg.id}`]?.x ?? baseBox.width;
        let lgHeight = effectivePositions[`size:group:${lg.id}`]?.y ?? baseBox.height;

        if (!collapsedSet.has(lg.id)) {
          for (const sg of smallGroups.filter((s) => s.parentGroupId === lg.id)) {
            const sp = resolvedSmallPos[sg.id];
            if (sp) {
              lgWidth = Math.max(lgWidth, sp.x + sp.width + 24);
              lgHeight = Math.max(lgHeight, sp.y + sp.height + 24);
            }
          }
        }

        if (viewMode === 'mixed') {
          for (const m of currentBundle.memberships.filter((mem) => mem.groupId === lg.id)) {
            const mp = resolvedMemPos[m.id];
            if (mp) {
              lgWidth = Math.max(lgWidth, mp.x + 220);
              lgHeight = Math.max(lgHeight, mp.y + 116);
            }
          }
        }

        const embeddedMembers = currentBundle.memberships
          .filter((m) => m.groupId === lg.id)
          .map((m) => {
            const p = currentBundle.people.find((per) => per.id === m.personId);
            if (!p) return null;
            if (!personPassesAttr(p)) return null;
            const res = resolvePersonView(
              p,
              actor,
              userProfiles,
              profileIcons,
              currentBundle.projectIcons
            );
            const roles = m.roleIds
              .map((rid) => currentBundle.project.roleTags.find((t) => t.id === rid))
              .filter((t): t is NonNullable<typeof t> => Boolean(t));
            return {
              personId: p.id,
              displayName: res.effectiveDisplayName,
              personColor: p.color,
              iconDataUrl: res.iconDataUrl,
              avatarPreset: res.avatarPreset,
              roles,
            };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);

        const iconDoc = lg.iconId ? currentBundle.projectIcons[lg.iconId] : null;
        const hasChildren = smallGroups.some((sg) => sg.parentGroupId === lg.id);
        const key = `group:${lg.id}`;

        nodes.push({
          id: key,
          type: 'groupNode',
          position: pos,
          style: { width: lgWidth, height: lgHeight },
          // レイヤー3: 大グループカード（zIndex: 10、選択時11 — 小グループ矢印12より常に背面）
          zIndex: selectedEntityKey === key ? 11 : 10,
          draggable: permissions.isEditor && interactionMode === 'move',
          data: {
            group: lg,
            iconDataUrl: iconDoc?.dataUrl || null,
            directCount: groupMemberCounts[lg.id]?.directCount ?? 0,
            totalCount: groupMemberCounts[lg.id]?.totalCount ?? 0,
            width: lgWidth,
            height: lgHeight,
            viewMode,
            embeddedMembers,
            isCollapsed: collapsedSet.has(lg.id),
            hasChildren,
            showHandles,
            canResize: permissions.isEditor && interactionMode === 'move',
            onResizingGroup: handleResizingGroup,
            onResizeGroup: handleResizeGroup,
            isDropTarget: dragHoverGroupId === lg.id && !dragIsCopyMode,
            isCopyDropTarget: dragHoverGroupId === lg.id && dragIsCopyMode,
            isHighlighted: selectedEntityKey === key,
            isDimmed: Boolean(selectedEntityKey) && !connectedEntityKeys.has(key),
            onFocusGroup: (gid: string) => onSelectEntityKey(`group:${gid}`),
            onOpenGroup: (gid: string) => {
              onSelectEntityKey(`group:${gid}`);
              onOpenGroupDetail(gid);
            },
            onFocusPerson: (pid: string) => onSelectEntityKey(`person:${pid}`),
            onOpenPerson: (pid: string) => {
              onSelectEntityKey(`person:${pid}`);
              onOpenPersonProfile(pid);
            },
            onToggleCollapse: (gid: string) => toggleGroupCollapse(activeDiagram.id, gid),
          },
        });
      }

      // B. 小グループ枠ノード（親の大グループ枠の中に parentId でネスト配置、親枠の外には出られない）
      for (const sg of smallGroups) {
        if (!sg.parentGroupId || collapsedSet.has(sg.parentGroupId)) continue;
        const parentNodeKey = `group:${sg.parentGroupId}`;
        if (!nodes.some((n) => n.id === parentNodeKey)) continue;
        if (
          hasFocusedGroup &&
          !focusedGroupIds.has(sg.id) &&
          !(sg.parentGroupId && focusedGroupIds.has(sg.parentGroupId))
        ) {
          continue;
        }

        const sp = resolvedSmallPos[sg.id];
        const embeddedMembers = currentBundle.memberships
          .filter((m) => m.groupId === sg.id)
          .map((m) => {
            const p = currentBundle.people.find((per) => per.id === m.personId);
            if (!p) return null;
            if (!personPassesAttr(p)) return null;
            const res = resolvePersonView(
              p,
              actor,
              userProfiles,
              profileIcons,
              currentBundle.projectIcons
            );
            const roles = m.roleIds
              .map((rid) => currentBundle.project.roleTags.find((t) => t.id === rid))
              .filter((t): t is NonNullable<typeof t> => Boolean(t));
            return {
              personId: p.id,
              displayName: res.effectiveDisplayName,
              personColor: p.color,
              iconDataUrl: res.iconDataUrl,
              avatarPreset: res.avatarPreset,
              roles,
            };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);

        const iconDoc = sg.iconId ? currentBundle.projectIcons[sg.iconId] : null;
        const key = `group:${sg.id}`;

        nodes.push({
          id: key,
          type: 'groupNode',
          parentId: parentNodeKey,
          extent: 'parent',
          position: { x: sp.x, y: sp.y },
          style: { width: sp.width, height: sp.height },
          // レイヤー6: 小グループカード（zIndex: 20、選択時21 — 小グループ矢印12/14より前面、ユーザ矢印22より背面）
          zIndex: selectedEntityKey === key ? 21 : 20,
          draggable: permissions.isEditor && interactionMode === 'move',
          data: {
            group: sg,
            iconDataUrl: iconDoc?.dataUrl || null,
            directCount: groupMemberCounts[sg.id]?.directCount ?? 0,
            totalCount: groupMemberCounts[sg.id]?.totalCount ?? 0,
            width: sp.width,
            height: sp.height,
            viewMode,
            embeddedMembers,
            isCollapsed: false,
            hasChildren: false,
            showHandles,
            canResize: permissions.isEditor && interactionMode === 'move',
            onResizingGroup: handleResizingGroup,
            onResizeGroup: handleResizeGroup,
            isDropTarget: dragHoverGroupId === sg.id && !dragIsCopyMode,
            isCopyDropTarget: dragHoverGroupId === sg.id && dragIsCopyMode,
            isHighlighted: selectedEntityKey === key,
            isDimmed: Boolean(selectedEntityKey) && !connectedEntityKeys.has(key),
            onFocusGroup: (gid: string) => onSelectEntityKey(`group:${gid}`),
            onOpenGroup: (gid: string) => {
              onSelectEntityKey(`group:${gid}`);
              onOpenGroupDetail(gid);
            },
            onFocusPerson: (pid: string) => onSelectEntityKey(`person:${pid}`),
            onOpenPerson: (pid: string) => {
              onSelectEntityKey(`person:${pid}`);
              onOpenPersonProfile(pid);
            },
            onToggleCollapse: () => {},
          },
        });
      }

      // C. 初期画面（所属中心 / mixedモード）のとき：
      //    各所属（Membership）ごとに、所属先のグループ枠の中に人物ノードを配置（複数所属なら各グループ内にその場所でのロール付きで配置）
      const personToRenderedNodeIds = new Map<string, string[]>();

      if (viewMode === 'mixed') {
        for (const mem of currentBundle.memberships) {
          const person = currentBundle.people.find((p) => p.id === mem.personId);
          const grp = currentBundle.groups.find((g) => g.id === mem.groupId);
          if (!person || !grp) continue;
          if (!personPassesAttr(person)) continue;

          const parentGroupNodeId = `group:${grp.id}`;
          if (!nodes.some((n) => n.id === parentGroupNodeId)) continue;

          const resolved = resolvePersonView(
            person,
            actor,
            userProfiles,
            profileIcons,
            currentBundle.projectIcons
          );

          const rolesHere = mem.roleIds
            .map((rid) => currentBundle.project.roleTags.find((t) => t.id === rid))
            .filter((t): t is NonNullable<typeof t> => Boolean(t));

          const mp = resolvedMemPos[mem.id] || { x: 28, y: 56 };
          const nodeId = `mem:${mem.id}`;

          const list = personToRenderedNodeIds.get(person.id) || [];
          list.push(nodeId);
          personToRenderedNodeIds.set(person.id, list);

          const matchesSearch =
            !q ||
            resolved.effectiveDisplayName.toLowerCase().includes(q) ||
            grp.name.toLowerCase().includes(q) ||
            rolesHere.some((r) => r.name.toLowerCase().includes(q));

          const personEntityKey = `person:${person.id}`;
          // キャンバス上のドラッグ移動は管理者・編集者のみ可能
          const canMoveThisPerson = permissions.isEditor && interactionMode === 'move';

          nodes.push({
            id: nodeId,
            type: 'scopedPersonNode',
            parentId: parentGroupNodeId,
            position: mp,
            // レイヤー9: ユーザカード（zIndex: 30、選択時35 — ユーザ矢印22/24より前面、フォーカス矢印40より背面）
            zIndex: selectedEntityKey === personEntityKey ? 35 : 30,
            draggable: canMoveThisPerson,
            data: {
              person,
              resolved,
              membershipId: mem.id,
              groupId: grp.id,
              groupName: grp.name,
              rolesHere,
              nodeStyle,
              showHandles,
              isHighlighted: selectedEntityKey === personEntityKey,
              isDimmed:
                (!matchesSearch && Boolean(q)) ||
                (Boolean(selectedEntityKey) && !connectedEntityKeys.has(personEntityKey)),
              onFocusPerson: (pid: string) => onSelectEntityKey(`person:${pid}`),
              onOpenPerson: (pid: string) => {
                onSelectEntityKey(`person:${pid}`);
                onOpenPersonProfile(pid);
              },
            },
          });
        }

        // どのグループにも所属していない未所属の人物は枠の外（下部）に配置
        const affiliatedIds = new Set(currentBundle.memberships.map((m) => m.personId));
        for (const person of currentBundle.people) {
          if (affiliatedIds.has(person.id)) continue;
          if (hasFocusedGroup) continue;
          if (!personPassesAttr(person)) continue;

          const unKey = `unaffiliated:${person.id}`;
          const pos =
            effectivePositions[unKey] ||
            nestedPlan.unaffiliatedPositions[unKey] || { x: 80, y: 520 };

          const resolved = resolvePersonView(
            person,
            actor,
            userProfiles,
            profileIcons,
            currentBundle.projectIcons
          );

          const globalRoles = person.globalRoleIds
            .map((rid) => currentBundle.project.roleTags.find((t) => t.id === rid))
            .filter((t): t is NonNullable<typeof t> => Boolean(t));

          personToRenderedNodeIds.set(person.id, [unKey]);
          const personEntityKey = `person:${person.id}`;
          const canMoveThisPerson = permissions.isEditor && interactionMode === 'move';

          nodes.push({
            id: unKey,
            type: 'scopedPersonNode',
            position: pos,
            zIndex: selectedEntityKey === personEntityKey ? 35 : 30,
            draggable: canMoveThisPerson,
            data: {
              person,
              resolved,
              membershipId: null,
              groupId: null,
              groupName: null,
              rolesHere: globalRoles,
              nodeStyle,
              showHandles,
              isHighlighted: selectedEntityKey === personEntityKey,
              isDimmed:
                Boolean(selectedEntityKey) && !connectedEntityKeys.has(personEntityKey),
              onFocusPerson: (pid: string) => onSelectEntityKey(`person:${pid}`),
              onOpenPerson: (pid: string) => {
                onSelectEntityKey(`person:${pid}`);
                onOpenPersonProfile(pid);
              },
            },
          });
        }
      }

      // D. 関係線の描画
      // レイヤー順（背面から）：
      // 1. 大グループ矢印(2) → 2. 大グループ矢印内容(4) → 3. 大グループカード(10)
      // → 4. 小グループ矢印(12) → 5. 小グループ矢印内容(14) → 6. 小グループカード(20)
      // → 7. ユーザ矢印(22) → 8. ユーザ矢印内容(24) → 9. ユーザカード(30)
      // （フォーカス時は矢印 40 → 矢印内容 50）
      const renderedNodeIdSet = new Set(nodes.map((n) => n.id));
      const showArrowsInMixed = Boolean(activeDiagram.filterConfig?.showMixedArrows);
      const showArrowsInGroups = activeDiagram.filterConfig?.showRelationships !== false;

      if (viewMode === 'mixed' && showArrowsInMixed) {
        // 初期画面（所属中心）で「矢印表示」ONのとき：グループ間・人物間・グループと人物間の全関係線を1対Nも含めて描画
        const rawPairs: {
          rel: (typeof currentBundle.relationships)[number];
          sNodeId: string;
          tNodeId: string;
          edgeTier: 'largeGroup' | 'smallGroup' | 'person';
          baseEdgeZ: number;
          isEdgeHighlighted: boolean;
          isEdgeSelected: boolean;
        }[] = [];

        for (const rel of currentBundle.relationships) {
          if (!relPassesTag(rel)) continue;
          // 人と人との公開関係線は完全撤廃
          if (rel.sourceKind === 'person' && rel.targetKind === 'person') {
            continue;
          }
          const srcNodeIds =
            rel.sourceKind === 'group'
              ? renderedNodeIdSet.has(`group:${rel.sourceId}`)
                ? [`group:${rel.sourceId}`]
                : []
              : personToRenderedNodeIds.get(rel.sourceId) || [];
          const tgtNodeIds =
            rel.targetKind === 'group'
              ? renderedNodeIdSet.has(`group:${rel.targetId}`)
                ? [`group:${rel.targetId}`]
                : []
              : personToRenderedNodeIds.get(rel.targetId) || [];

          if (srcNodeIds.length === 0 || tgtNodeIds.length === 0) continue;

          let edgeTier: 'largeGroup' | 'smallGroup' | 'person' = 'person';
          let baseEdgeZ = 22;
          if (rel.sourceKind === 'group' && rel.targetKind === 'group') {
            const srcGrp = currentBundle.groups.find((g) => g.id === rel.sourceId);
            const tgtGrp = currentBundle.groups.find((g) => g.id === rel.targetId);
            if (srcGrp?.kind === 'small' || tgtGrp?.kind === 'small') {
              edgeTier = 'smallGroup';
              baseEdgeZ = 12;
            } else {
              edgeTier = 'largeGroup';
              baseEdgeZ = 2;
            }
          }

          const sEntityKey = `${rel.sourceKind}:${rel.sourceId}`;
          const tEntityKey = `${rel.targetKind}:${rel.targetId}`;
          const isEdgeSelected = selectedEntityKey === `rel:${rel.id}`;
          const isEdgeHighlighted =
            isEdgeSelected ||
            selectedEntityKey === sEntityKey ||
            selectedEntityKey === tEntityKey;

          for (const sNodeId of srcNodeIds) {
            for (const tNodeId of tgtNodeIds) {
              if (sNodeId === tNodeId) continue;
              rawPairs.push({
                rel,
                sNodeId,
                tNodeId,
                edgeTier,
                baseEdgeZ,
                isEdgeHighlighted,
                isEdgeSelected,
              });
            }
          }
        }

        const pairCounts = new Map<string, number>();
        for (const item of rawPairs) {
          const pk = [item.sNodeId, item.tNodeId].sort().join('--');
          pairCounts.set(pk, (pairCounts.get(pk) || 0) + 1);
        }

        const pairIdxTracker = new Map<string, number>();
        for (const item of rawPairs) {
          const {
            rel,
            sNodeId,
            tNodeId,
            edgeTier,
            baseEdgeZ,
            isEdgeHighlighted,
            isEdgeSelected,
          } = item;
          const pk = [sNodeId, tNodeId].sort().join('--');
          const pairIndex = pairIdxTracker.get(pk) || 0;
          pairIdxTracker.set(pk, pairIndex + 1);
          const pairTotal = pairCounts.get(pk) || 1;

          const handles = resolveBestHandles(
            sNodeId,
            tNodeId,
            rel.sourceHandle,
            rel.targetHandle,
            nodes
          );
          const canEditRel = canManageRelationship(actor, rel, currentBundle);

          edges.push({
            id: `rel:${rel.id}__${sNodeId}__${tNodeId}`,
            source: sNodeId,
            target: tNodeId,
            sourceHandle: handles.sourceHandle,
            targetHandle: handles.targetHandle,
            type: 'smartRelation',
            reconnectable: isEdgeSelected && canEditRel,
            zIndex: isEdgeHighlighted ? 40 : baseEdgeZ,
            markerEnd:
              rel.direction === 'forward' || rel.direction === 'bidirectional'
                ? { type: MarkerType.ArrowClosed, color: rel.color, width: 18, height: 18 }
                : undefined,
            markerStart:
              rel.direction === 'bidirectional'
                ? { type: MarkerType.ArrowClosed, color: rel.color, width: 18, height: 18 }
                : undefined,
            data: {
              relationshipId: rel.id,
              label: rel.label,
              direction: rel.direction,
              color: rel.color,
              lineStyle: rel.lineStyle,
              pairIndex,
              pairTotal,
              edgeTier,
              isHighlighted: isEdgeHighlighted,
              isSelected: isEdgeSelected,
              canReconnect: canEditRel,
              onFocusRelationship: (rid: string) => onSelectEntityKey(`rel:${rid}`),
              onOpenRelationship: canEditRel
                ? (rid: string) => onOpenRelationshipEditor(rid)
                : undefined,
            },
          });
        }

        // 自分用プライベートメモ連動の片方向矢印（初期画面の矢印表示ON時も自分→相手で描画）
        if (myPersonForNotes) {
          const mySrcIds = personToRenderedNodeIds.get(myPersonForNotes.id) || [];
          if (mySrcIds.length > 0) {
            for (const [targetPersonId, note] of Object.entries(myPrivateNotes)) {
              if (targetPersonId === myPersonForNotes.id) continue;
              const tgtIds = personToRenderedNodeIds.get(targetPersonId) || [];
              if (tgtIds.length === 0) continue;
              const sNodeId = mySrcIds[0];
              const tNodeId = tgtIds[0];
              const edgeId = `privnote:${targetPersonId}`;
              const isEdgeSelected = selectedEntityKey === edgeId;
              const isEdgeHighlighted =
                isEdgeSelected ||
                selectedEntityKey === `person:${myPersonForNotes.id}` ||
                selectedEntityKey === `person:${targetPersonId}`;
              const handles = resolveBestHandles(
                sNodeId,
                tNodeId,
                note.sourceHandle,
                note.targetHandle,
                nodes
              );
              edges.push({
                id: `${edgeId}__${sNodeId}__${tNodeId}`,
                source: sNodeId,
                target: tNodeId,
                sourceHandle: handles.sourceHandle,
                targetHandle: handles.targetHandle,
                type: 'smartRelation',
                reconnectable: isEdgeSelected,
                zIndex: isEdgeHighlighted ? 40 : 22,
                markerEnd: { type: MarkerType.ArrowClosed, color: '#7c3aed', width: 18, height: 18 },
                data: {
                  relationshipId: edgeId,
                  label: formatPrivateNoteEdgeLabel(note),
                  direction: 'forward',
                  color: '#7c3aed',
                  lineStyle: 'solid',
                  pairIndex: 0,
                  pairTotal: 1,
                  edgeTier: 'person',
                  isHighlighted: isEdgeHighlighted,
                  isSelected: isEdgeSelected,
                  canReconnect: true,
                  onFocusRelationship: () => onSelectEntityKey(edgeId),
                  onOpenRelationship: () => onOpenPrivateNoteEditor(targetPersonId),
                },
              });
            }
          }
        }
      } else if (viewMode === 'groups' && showArrowsInGroups) {
        const groupRels = currentBundle.relationships.filter(
          (r) =>
            r.sourceKind === 'group' &&
            r.targetKind === 'group' &&
            relPassesTag(r) &&
            renderedNodeIdSet.has(`group:${r.sourceId}`) &&
            renderedNodeIdSet.has(`group:${r.targetId}`)
        );

        const pairCounts = new Map<string, number>();
        for (const r of groupRels) {
          const pk = [`group:${r.sourceId}`, `group:${r.targetId}`].sort().join('--');
          pairCounts.set(pk, (pairCounts.get(pk) || 0) + 1);
        }

        const pairIdxTracker = new Map<string, number>();
        for (const rel of groupRels) {
          const sKey = `group:${rel.sourceId}`;
          const tKey = `group:${rel.targetId}`;
          const pk = [sKey, tKey].sort().join('--');
          const pairIndex = pairIdxTracker.get(pk) || 0;
          pairIdxTracker.set(pk, pairIndex + 1);
          const pairTotal = pairCounts.get(pk) || 1;
          const srcGrp = currentBundle.groups.find((g) => g.id === rel.sourceId);
          const tgtGrp = currentBundle.groups.find((g) => g.id === rel.targetId);
          const isSmallGroupRel = srcGrp?.kind === 'small' || tgtGrp?.kind === 'small';
          const edgeTier: 'largeGroup' | 'smallGroup' = isSmallGroupRel
            ? 'smallGroup'
            : 'largeGroup';
          const baseEdgeZ = isSmallGroupRel ? 12 : 2;
          const isEdgeSelected = selectedEntityKey === `rel:${rel.id}`;
          const isEdgeHighlighted =
            isEdgeSelected ||
            selectedEntityKey === sKey ||
            selectedEntityKey === tKey ||
            (srcGrp?.parentGroupId && selectedEntityKey === `group:${srcGrp.parentGroupId}`) ||
            (tgtGrp?.parentGroupId && selectedEntityKey === `group:${tgtGrp.parentGroupId}`);

          const handles = resolveBestHandles(
            sKey,
            tKey,
            rel.sourceHandle,
            rel.targetHandle,
            nodes
          );

          edges.push({
            id: `rel:${rel.id}`,
            source: sKey,
            target: tKey,
            sourceHandle: handles.sourceHandle,
            targetHandle: handles.targetHandle,
            type: 'smartRelation',
            reconnectable: isEdgeSelected && permissions.isEditor,
            zIndex: isEdgeHighlighted ? 40 : baseEdgeZ,
            markerEnd:
              rel.direction === 'forward' || rel.direction === 'bidirectional'
                ? { type: MarkerType.ArrowClosed, color: rel.color, width: 18, height: 18 }
                : undefined,
            markerStart:
              rel.direction === 'bidirectional'
                ? { type: MarkerType.ArrowClosed, color: rel.color, width: 18, height: 18 }
                : undefined,
            data: {
              relationshipId: rel.id,
              label: rel.label,
              direction: rel.direction,
              color: rel.color,
              lineStyle: rel.lineStyle,
              pairIndex,
              pairTotal,
              edgeTier,
              isHighlighted: isEdgeHighlighted,
              isSelected: isEdgeSelected,
              canReconnect: permissions.isEditor,
              onFocusRelationship: (rid: string) => onSelectEntityKey(`rel:${rid}`),
              onOpenRelationship: permissions.isEditor
                ? (rid: string) => onOpenRelationshipEditor(rid)
                : undefined,
            },
          });
        }
      }

      return { computedNodes: nodes, computedEdges: edges };
    }

    // ------------------------------------------------------------------------
    // モード2: 人物図（人中心 / people）
    // - 所属しているグループとロールは人名の「右脇」にずらっと表示
    // - 関係の線と内容の意味は強いため、文字情報（ラベル）をしっかり表示
    // ------------------------------------------------------------------------
    const fallbackPeoplePositions = computeAutoLayoutPositions(
      'people',
      currentBundle.groups,
      currentBundle.people,
      currentBundle.memberships,
      currentBundle.relationships,
      activeDiagram.collapsedGroupIds
    );

    const visiblePersonKeys = new Set<string>();

    currentBundle.people.forEach((person, idx) => {
      const personMems = currentBundle.memberships.filter((m) => m.personId === person.id);

      if (hasFocusedGroup) {
        const childIds = currentBundle.groups
          .filter((g) => g.parentGroupId && focusedGroupIds.has(g.parentGroupId))
          .map((g) => g.id);
        const targetSet = new Set([...focusedGroupIds, ...childIds]);
        if (!personMems.some((m) => targetSet.has(m.groupId))) return;
      }
      if (!personPassesAttr(person)) return;

      const key = `person:${person.id}`;
      visiblePersonKeys.add(key);

      const pos = activeDiagram.nodePositions[key] ||
        fallbackPeoplePositions[key] || {
          x: 80 + (idx % 3) * 420,
          y: 80 + Math.floor(idx / 3) * 200,
        };

      const resolved = resolvePersonView(
        person,
        actor,
        userProfiles,
        profileIcons,
        currentBundle.projectIcons
      );

      const globalRoles = person.globalRoleIds
        .map((rid) => currentBundle.project.roleTags.find((t) => t.id === rid))
        .filter((t): t is NonNullable<typeof t> => Boolean(t));

      const skills = person.skillIds
        .map((sid) => currentBundle.project.skillTags.find((t) => t.id === sid))
        .filter((t): t is NonNullable<typeof t> => Boolean(t));

      const groupMemberships = personMems
        .map((m) => {
          const grp = currentBundle.groups.find((g) => g.id === m.groupId);
          if (!grp) return null;
          const roles = m.roleIds
            .map((rid) => currentBundle.project.roleTags.find((t) => t.id === rid))
            .filter((t): t is NonNullable<typeof t> => Boolean(t));
          return {
            groupId: grp.id,
            groupName: formatGroupHierarchyName(grp, currentBundle.groups, { preferShortName: true }),
            groupColor: grp.color,
            roles,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      const matchesSearch =
        !q ||
        resolved.effectiveDisplayName.toLowerCase().includes(q) ||
        globalRoles.some((r) => r.name.toLowerCase().includes(q)) ||
        groupMemberships.some(
          (gm) =>
            gm.groupName.toLowerCase().includes(q) ||
            gm.roles.some((r) => r.name.toLowerCase().includes(q))
        );

      nodes.push({
        id: key,
        type: 'personNode',
        position: pos,
        // レイヤー9: ユーザカード（zIndex: 30、選択時35）
        zIndex: selectedEntityKey === key ? 35 : 30,
        // キャンバス上のドラッグ移動は管理者・編集者のみ可能
        draggable: permissions.isEditor && interactionMode === 'move',
        data: {
          person,
          resolved,
          globalRoles,
          skills,
          groupMemberships,
          nodeStyle,
          showHandles,
          isHighlighted: selectedEntityKey === key,
          isDimmed:
            (!matchesSearch && Boolean(q)) ||
            (Boolean(selectedEntityKey) && !connectedEntityKeys.has(key)),
          onFocusPerson: (pid: string) => onSelectEntityKey(`person:${pid}`),
          onOpenPerson: (pid: string) => {
            onSelectEntityKey(`person:${pid}`);
            onOpenPersonProfile(pid);
          },
        },
      });
    });

    // グループ所属をエッジ線として可視化＆編集可能にするモード（peopleモードの「グループ所属線：ON」時）
    const showPersonGroupEdges = Boolean(activeDiagram.filterConfig?.showPersonGroupEdges);
    if (showPersonGroupEdges) {
      // 全グループを上部に配置し、メンバー0人のグループにも「つなぐ」で所属追加できるようにする
      const orderedGroups = sortGroupsHierarchically(currentBundle.groups).filter((g) => {
        if (!hasFocusedGroup) return true;
        return focusedGroupIds.has(g.id) || (g.parentGroupId ? focusedGroupIds.has(g.parentGroupId) : false);
      });
      const visibleGroupIds = new Set(orderedGroups.map((g) => g.id));

      orderedGroups.forEach((grp, gIdx) => {
        const gNodeKey = `people_grp:${grp.id}`;
        const pos = activeDiagram.nodePositions[gNodeKey] || {
          x: 60 + (gIdx % 4) * 300,
          y: -140 - Math.floor(gIdx / 4) * 110,
        };
        const iconDoc = grp.iconId ? currentBundle.projectIcons[grp.iconId] : null;
        const cnt = groupMemberCounts[grp.id] || { directCount: 0, totalCount: 0 };
        nodes.push({
          id: gNodeKey,
          type: 'groupNode',
          position: pos,
          zIndex: selectedEntityKey === `group:${grp.id}` ? 25 : 15,
          draggable: permissions.isEditor && interactionMode === 'move',
          style: { width: 260, height: 64 },
          data: {
            group: {
              ...grp,
              name: formatGroupHierarchyName(grp, currentBundle.groups, { preferShortName: true }),
            },
            iconDataUrl: iconDoc?.dataUrl ?? null,
            directCount: cnt.directCount,
            totalCount: cnt.totalCount,
            viewMode: 'mixed',
            isCollapsed: false,
            hasChildren: false,
            embeddedMembers: [],
            showHandles,
            canResize: false,
            isDropTarget: false,
            isCopyDropTarget: false,
            isHighlighted: selectedEntityKey === `group:${grp.id}`,
            isDimmed:
              Boolean(selectedEntityKey) && !connectedEntityKeys.has(`group:${grp.id}`),
            onFocusGroup: (gid: string) => onSelectEntityKey(`group:${gid}`),
            onOpenGroup: (gid: string) => {
              onSelectEntityKey(`group:${gid}`);
              onOpenGroupDetail(gid);
            },
            onToggleCollapse: () => {},
            onFocusPerson: (pid: string) => onSelectEntityKey(`person:${pid}`),
            onOpenPerson: (pid: string) => onOpenPersonProfile(pid),
          },
        });
      });

      for (const m of currentBundle.memberships) {
        const sKey = `person:${m.personId}`;
        const tKey = `people_grp:${m.groupId}`;
        if (!visiblePersonKeys.has(sKey) || !visibleGroupIds.has(m.groupId)) continue;
        const grp = currentBundle.groups.find((g) => g.id === m.groupId);
        const person = currentBundle.people.find((p) => p.id === m.personId);
        if (!grp || !person) continue;
        const roleLabels = m.roleIds
          .map((rid) => currentBundle.project.roleTags.find((t) => t.id === rid)?.name)
          .filter(Boolean)
          .join(' / ');
        const isEdgeHighlighted =
          selectedEntityKey === sKey ||
          selectedEntityKey === `group:${grp.id}` ||
          selectedEntityKey === `memedge:${m.id}`;
        const handles = resolveBestHandles(sKey, tKey, null, null, nodes);
        const canEditMem = canEditPersonCard(actor, person, currentBundle);
        edges.push({
          id: `memedge:${m.id}`,
          source: sKey,
          target: tKey,
          sourceHandle: handles.sourceHandle,
          targetHandle: handles.targetHandle,
          type: 'smartRelation',
          zIndex: isEdgeHighlighted ? 40 : 18,
          markerEnd: { type: MarkerType.ArrowClosed, color: grp.color, width: 14, height: 14 },
          data: {
            relationshipId: `memedge:${m.id}`,
            label: roleLabels || '所属',
            direction: 'forward',
            color: grp.color,
            lineStyle: 'dashed',
            pairIndex: 0,
            pairTotal: 1,
            edgeTier: 'person',
            isHighlighted: isEdgeHighlighted,
            isSelected: selectedEntityKey === `memedge:${m.id}`,
            canReconnect: false,
            onFocusRelationship: () => onSelectEntityKey(`memedge:${m.id}`),
            onOpenRelationship: canEditMem
              ? () => onOpenMembershipQuickEditor(m.id, m.personId, m.groupId)
              : undefined,
          },
        });
      }
    }

    // 自分用プライベートメモ連動の片方向矢印（本人限定・他者完全非公開・頭10文字表示）
    // ※人と人との公開関係線は完全撤廃し、自分用メモと完全連動させる
    if (myPersonForNotes && activeDiagram.filterConfig?.showRelationships !== false) {
      const sKey = `person:${myPersonForNotes.id}`;
      if (visiblePersonKeys.has(sKey)) {
        for (const [targetPersonId, note] of Object.entries(myPrivateNotes)) {
          if (targetPersonId === myPersonForNotes.id) continue;
          const tKey = `person:${targetPersonId}`;
          if (!visiblePersonKeys.has(tKey)) continue;

          const edgeId = `privnote:${targetPersonId}`;
          const isEdgeSelected = selectedEntityKey === edgeId;
          const isEdgeHighlighted =
            isEdgeSelected || selectedEntityKey === sKey || selectedEntityKey === tKey;
          const handles = resolveBestHandles(
            sKey,
            tKey,
            note.sourceHandle,
            note.targetHandle,
            nodes
          );
          edges.push({
            id: edgeId,
            source: sKey,
            target: tKey,
            sourceHandle: handles.sourceHandle,
            targetHandle: handles.targetHandle,
            type: 'smartRelation',
            reconnectable: isEdgeSelected,
            zIndex: isEdgeHighlighted ? 40 : 22,
            markerEnd: { type: MarkerType.ArrowClosed, color: '#7c3aed', width: 18, height: 18 },
            data: {
              relationshipId: edgeId,
              label: formatPrivateNoteEdgeLabel(note),
              direction: 'forward',
              color: '#7c3aed',
              lineStyle: 'solid',
              pairIndex: 0,
              pairTotal: 1,
              edgeTier: 'person',
              isHighlighted: isEdgeHighlighted,
              isSelected: isEdgeSelected,
              canReconnect: true,
              onFocusRelationship: () => onSelectEntityKey(edgeId),
              onOpenRelationship: () => onOpenPrivateNoteEditor(targetPersonId),
            },
          });
        }
      }
    }

    return { computedNodes: nodes, computedEdges: edges };
  }, [
    currentBundle,
    activeDiagram,
    searchQuery,
    actor,
    userProfiles,
    profileIcons,
    myPrivateNotes,
    selectedEntityKey,
    connectedEntityKeys,
    permissions.isEditor,
    interactionMode,
    isExportingPng,
    handleResizingGroup,
    handleResizeGroup,
    groupMemberCounts,
    dragHoverGroupId,
    dragIsCopyMode,
    onSelectEntityKey,
    onOpenGroupDetail,
    onOpenPersonProfile,
    onOpenPrivateNoteEditor,
    onOpenMembershipQuickEditor,
    onOpenRelationshipEditor,
    toggleGroupCollapse,
  ]);

  const [nodes, setNodes, onNodesChange] = useNodesState(computedNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(computedEdges);
  setNodesRef.current = setNodes;

  useEffect(() => {
    setNodes((prev) => {
      const prevMap = new Map(prev.map((n) => [n.id, n]));
      return computedNodes.map((n) => {
        const existing = prevMap.get(n.id);
        if (!existing) return n;
        return {
          ...n,
          measured: existing.measured,
          selected: existing.selected,
          dragging: existing.dragging,
        };
      });
    });
  }, [computedNodes, setNodes]);

  useEffect(() => {
    setEdges(computedEdges);
  }, [computedEdges, setEdges]);

  // ノードのキャンバス絶対座標とグループ枠の当たり判定ヘルパー
  const findTargetGroupAtAbsolutePoint = useCallback(
    (absCenterX: number, absCenterY: number, allNodes: Node[]): { groupId: string; relX: number; relY: number } | null => {
      const nodeMap = new Map(allNodes.map((n) => [n.id, n]));

      const getAbsPos = (n: Node): { x: number; y: number } => {
        let x = n.position.x;
        let y = n.position.y;
        let currParentId = n.parentId;
        while (currParentId) {
          const p = nodeMap.get(currParentId);
          if (!p) break;
          x += p.position.x;
          y += p.position.y;
          currParentId = p.parentId;
        }
        return { x, y };
      };

      // 小グループ（内側）を優先して判定し、次に大グループ（外側）を判定する
      const groupNodes = allNodes.filter((n) => n.id.startsWith('group:'));
      const smallGroupNodes = groupNodes.filter((n) => Boolean(n.parentId));
      const largeGroupNodes = groupNodes.filter((n) => !n.parentId);

      for (const gn of [...smallGroupNodes, ...largeGroupNodes]) {
        const abs = getAbsPos(gn);
        const w = (gn.style?.width as number) || (gn.data?.width as number) || 300;
        const h = (gn.style?.height as number) || (gn.data?.height as number) || 220;
        if (
          absCenterX >= abs.x &&
          absCenterX <= abs.x + w &&
          absCenterY >= abs.y &&
          absCenterY <= abs.y + h
        ) {
          return {
            groupId: gn.id.replace('group:', ''),
            relX: Math.max(16, Math.round(absCenterX - abs.x - 85)),
            relY: Math.max(46, Math.round(absCenterY - abs.y - 30)),
          };
        }
      }
      return null;
    },
    []
  );

  // ドラッグ中のリアルタイム判定（グループドラッグ時は周囲を自動押し出し、人物ドラッグ時は別グループ移動/コピー判定）
  // ※ドラッグ移動は管理者・編集者のみ可能
  const handleNodeDrag = useCallback(
    (event: React.MouseEvent | MouseEvent | TouchEvent, node: Node) => {
      if (!permissions.isEditor) return;
      if (!activeDiagram || !currentBundle) return;

      // グループ枠のドラッグ移動時：他ノードのみインプレース押し出し（全ノード再構築せず点滅を完全防止）
      if (
        (activeDiagram.viewMode === 'mixed' || activeDiagram.viewMode === 'groups') &&
        node.id.startsWith('group:')
      ) {
        const gid = node.id.replace('group:', '');
        const w = (node.style?.width as number) || 260;
        const h = (node.style?.height as number) || 180;
        scheduleInPlacePushout(gid, {
          x: node.position.x,
          y: node.position.y,
          width: w,
          height: h,
        });
        return;
      }

      if (activeDiagram.viewMode !== 'mixed') return;
      if (!node.id.startsWith('mem:') && !node.id.startsWith('unaffiliated:')) return;

      const isCopy =
        ('ctrlKey' in event && Boolean(event.ctrlKey)) ||
        ('metaKey' in event && Boolean(event.metaKey)) ||
        ('altKey' in event && Boolean(event.altKey)) ||
        ('buttons' in event && (event.buttons === 2 || event.buttons === 3));

      setDragIsCopyMode(isCopy);

      const nodeMap = new Map(nodes.map((n) => [n.id, n]));
      let absX = node.position.x;
      let absY = node.position.y;
      let currParentId = node.parentId;
      while (currParentId) {
        const p = nodeMap.get(currParentId);
        if (!p) break;
        absX += p.position.x;
        absY += p.position.y;
        currParentId = p.parentId;
      }

      const hit = findTargetGroupAtAbsolutePoint(absX + 90, absY + 32, nodes);
      const currentGroupId = (node.data?.groupId as string | null) || null;
      if (hit && hit.groupId !== currentGroupId) {
        setDragHoverGroupId(hit.groupId);
      } else {
        setDragHoverGroupId(null);
      }
    },
    [
      activeDiagram,
      currentBundle,
      findTargetGroupAtAbsolutePoint,
      nodes,
      permissions.isEditor,
      scheduleInPlacePushout,
    ]
  );

  // ドラッグ終了時の処理（管理者・編集者のみ可能）
  const handleNodeDragStop = useCallback(
    async (event: React.MouseEvent | MouseEvent | TouchEvent, node: Node) => {
      setDragHoverGroupId(null);
      setDragIsCopyMode(false);
      if (pushoutRafRef.current !== null) {
        cancelAnimationFrame(pushoutRafRef.current);
        pushoutRafRef.current = null;
      }
      pendingPushoutRef.current = null;
      dragSnapshotRef.current = null;
      if (!activeDiagram || !currentBundle || !permissions.isEditor) return;

      // グループ枠のドラッグ終了時：重なり押し出し結果をまとめて保存
      if (
        (activeDiagram.viewMode === 'mixed' || activeDiagram.viewMode === 'groups') &&
        node.id.startsWith('group:')
      ) {
        const gid = node.id.replace('group:', '');
        const w = (node.style?.width as number) || 260;
        const h = (node.style?.height as number) || 180;
        const updates = computeResizePushoutUpdates(gid, {
          x: node.position.x,
          y: node.position.y,
          width: w,
          height: h,
        });
        await updateMultipleNodePositions(activeDiagram.id, updates);
        return;
      }

      if (
        activeDiagram.viewMode === 'mixed' &&
        (node.id.startsWith('mem:') || node.id.startsWith('unaffiliated:'))
      ) {
        const isCopy =
          ('ctrlKey' in event && Boolean(event.ctrlKey)) ||
          ('metaKey' in event && Boolean(event.metaKey)) ||
          ('altKey' in event && Boolean(event.altKey)) ||
          ('button' in event && event.button === 2);

        const nodeMap = new Map(nodes.map((n) => [n.id, n]));
        let absX = node.position.x;
        let absY = node.position.y;
        let currParentId = node.parentId;
        while (currParentId) {
          const p = nodeMap.get(currParentId);
          if (!p) break;
          absX += p.position.x;
          absY += p.position.y;
          currParentId = p.parentId;
        }

        const hit = findTargetGroupAtAbsolutePoint(absX + 90, absY + 32, nodes);
        const currentGroupId = (node.data?.groupId as string | null) || null;
        const membershipId = (node.data?.membershipId as string | null) || null;
        const person = node.data?.person as { id: string; displayName: string } | undefined;

        if (person && hit && hit.groupId !== currentGroupId) {
          const targetGroup = currentBundle.groups.find((g) => g.id === hit.groupId);
          const result = await moveOrCopyMembershipByDrag({
            personId: person.id,
            sourceMembershipId: membershipId,
            targetGroupId: hit.groupId,
            isCopy,
          });
          await updateNodePosition(activeDiagram.id, `mem:${result.membershipId}`, {
            x: hit.relX,
            y: hit.relY,
          });
          if (targetGroup) {
            setDragFeedbackToast(
              result.action === 'copied'
                ? `「${person.displayName}」を「${targetGroup.name}」にも複数所属（コピー）させました`
                : `「${person.displayName}」の所属を「${targetGroup.name}」へ移動しました`
            );
            setTimeout(() => setDragFeedbackToast(null), 3500);
          }
          return;
        }

        // 同じグループ内（または枠外へ出そうとした場合）は所属グループ枠の内部に座標を収める
        const clampedX = Math.max(16, Math.round(node.position.x));
        const clampedY = Math.max(46, Math.round(node.position.y));
        await updateNodePosition(activeDiagram.id, node.id, {
          x: clampedX,
          y: clampedY,
        });
        return;
      }

      // 人物図のノード座標保存
      await updateNodePosition(activeDiagram.id, node.id, {
        x: Math.round(node.position.x),
        y: Math.round(node.position.y),
      });
    },
    [
      activeDiagram,
      computeResizePushoutUpdates,
      currentBundle,
      findTargetGroupAtAbsolutePoint,
      moveOrCopyMembershipByDrag,
      nodes,
      permissions.isEditor,
      updateMultipleNodePositions,
      updateNodePosition,
    ]
  );

  const resolveNodeEndpoint = useCallback(
    (handleNodeId: string): { kind: EntityKind; id: string } | null => {
      if (!currentBundle) return null;
      if (handleNodeId.startsWith('group:')) {
        return { kind: 'group', id: handleNodeId.replace('group:', '') };
      }
      if (handleNodeId.startsWith('people_grp:')) {
        return { kind: 'group', id: handleNodeId.replace('people_grp:', '') };
      }
      if (handleNodeId.startsWith('person:')) {
        return { kind: 'person', id: handleNodeId.replace('person:', '') };
      }
      if (handleNodeId.startsWith('unaffiliated:')) {
        return { kind: 'person', id: handleNodeId.replace('unaffiliated:', '') };
      }
      if (handleNodeId.startsWith('mem:')) {
        const memId = handleNodeId.replace('mem:', '');
        const mem = currentBundle.memberships.find((m) => m.id === memId);
        if (mem) return { kind: 'person', id: mem.personId };
      }
      return null;
    },
    [currentBundle]
  );

  // キャンバス上の四方の点から別の四方の点へドラッグして接続：
  // - 人↔人：自分用プライベートメモ（片方向・他者非公開）と完全連動
  // - 人↔グループ（グループ所属線ON時）：グループへの所属・ロール編集
  // - グループ↔グループ：グループ間の公開関係線
  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target || !currentBundle) {
        return;
      }

      const src = resolveNodeEndpoint(connection.source);
      const tgt = resolveNodeEndpoint(connection.target);
      if (!src || !tgt) return;

      const srcHandle = normalizeHandleSide(connection.sourceHandle);
      const tgtHandle = normalizeHandleSide(connection.targetHandle);

      // 1. 人物 ↔ 人物：自分用プライベートメモ（本人限定・片方向）と完全連動
      if (src.kind === 'person' && tgt.kind === 'person') {
        if (src.id === tgt.id) return;
        const myCard = currentBundle.people.find((p) => actor.uid && p.linkedUid === actor.uid);
        if (!myCard) {
          setDragFeedbackToast('自分用メモの矢印を作るには、ログインして自分の人物カードを作成してください');
          setTimeout(() => setDragFeedbackToast(null), 3500);
          return;
        }
        if (src.id !== myCard.id && tgt.id !== myCard.id) {
          setDragFeedbackToast('人と人をつなぐのは「自分のカード → 相手（自分用メモ・本人限定）」のみ作成できます');
          setTimeout(() => setDragFeedbackToast(null), 3500);
          return;
        }
        const targetPersonId = src.id === myCard.id ? tgt.id : src.id;
        const alignedHandles =
          src.id === myCard.id
            ? { sourceHandle: srcHandle, targetHandle: tgtHandle }
            : { sourceHandle: tgtHandle, targetHandle: srcHandle };
        onOpenPrivateNoteEditor(targetPersonId, alignedHandles);
        return;
      }

      // 2. 人物 ↔ グループ（特に人物図のグループ所属線ON時）：所属＆ロールを追加・編集
      if (
        (src.kind === 'person' && tgt.kind === 'group') ||
        (src.kind === 'group' && tgt.kind === 'person')
      ) {
        const personId = src.kind === 'person' ? src.id : tgt.id;
        const groupId = src.kind === 'group' ? src.id : tgt.id;
        const targetPerson = currentBundle.people.find((p) => p.id === personId);
        if (
          activeDiagram?.viewMode === 'people' &&
          activeDiagram.filterConfig?.showPersonGroupEdges
        ) {
          if (!targetPerson || !canEditPersonCard(actor, targetPerson, currentBundle)) {
            setDragFeedbackToast('一般ログインユーザーは、自分自身のカードのグループ所属のみ編集できます');
            setTimeout(() => setDragFeedbackToast(null), 3200);
            return;
          }
          const existingMem = currentBundle.memberships.find(
            (m) => m.personId === personId && m.groupId === groupId
          );
          onOpenMembershipQuickEditor(existingMem?.id ?? null, personId, groupId);
          return;
        }
      }

      // 3. グループ ↔ グループ（およびグループ関連の公開関係線）
      if (
        !canManageRelationship(
          actor,
          {
            sourceKind: src.kind,
            sourceId: src.id,
            targetKind: tgt.kind,
            targetId: tgt.id,
          },
          currentBundle
        )
      ) {
        setDragFeedbackToast('グループ関係線の作成には管理者権限が必要です');
        setTimeout(() => setDragFeedbackToast(null), 3200);
        return;
      }

      onOpenRelationshipEditor(null, src, tgt, srcHandle, tgtHandle);
    },
    [
      activeDiagram,
      actor,
      currentBundle,
      onOpenMembershipQuickEditor,
      onOpenPrivateNoteEditor,
      onOpenRelationshipEditor,
      resolveNodeEndpoint,
    ]
  );

  // 線を選択してから結点（端点）を別の四方（または別カード）へドラッグして結合場所を付け替える
  const handleReconnect = useCallback(
    async (oldEdge: Edge, newConnection: Connection) => {
      if (!currentBundle || !newConnection.source || !newConnection.target) {
        return;
      }

      // 自分用プライベートメモ矢印のハンドル付け替え
      if (oldEdge.id.startsWith('privnote:')) {
        const targetPersonId = oldEdge.id.replace('privnote:', '');
        const existingNote = myPrivateNotes[targetPersonId];
        if (!existingNote) return;
        const srcHandle =
          normalizeHandleSide(newConnection.sourceHandle) ??
          normalizeHandleSide(oldEdge.sourceHandle) ??
          existingNote.sourceHandle ??
          null;
        const tgtHandle =
          normalizeHandleSide(newConnection.targetHandle) ??
          normalizeHandleSide(oldEdge.targetHandle) ??
          existingNote.targetHandle ??
          null;
        await savePrivatePersonNote(targetPersonId, existingNote.memo, existingNote.tags, {
          sourceHandle: srcHandle,
          targetHandle: tgtHandle,
        });
        onSelectEntityKey(oldEdge.id);
        setDragFeedbackToast('自分用メモ矢印の結合位置を変更しました');
        setTimeout(() => setDragFeedbackToast(null), 2400);
        return;
      }

      const relId = oldEdge.id.replace('rel:', '').split('__')[0];
      const existingRel = currentBundle.relationships.find((r) => r.id === relId);
      if (!existingRel) return;

      const src = resolveNodeEndpoint(newConnection.source);
      const tgt = resolveNodeEndpoint(newConnection.target);
      if (!src || !tgt) return;

      if (
        !canManageRelationship(actor, existingRel, currentBundle) ||
        !canManageRelationship(
          actor,
          {
            sourceKind: src.kind,
            sourceId: src.id,
            targetKind: tgt.kind,
            targetId: tgt.id,
          },
          currentBundle
        )
      ) {
        return;
      }

      const srcHandle =
        normalizeHandleSide(newConnection.sourceHandle) ??
        normalizeHandleSide(oldEdge.sourceHandle) ??
        existingRel.sourceHandle ??
        null;
      const tgtHandle =
        normalizeHandleSide(newConnection.targetHandle) ??
        normalizeHandleSide(oldEdge.targetHandle) ??
        existingRel.targetHandle ??
        null;

      await upsertRelationship({
        id: existingRel.id,
        sourceKind: src.kind,
        sourceId: src.id,
        targetKind: tgt.kind,
        targetId: tgt.id,
        sourceHandle: srcHandle,
        targetHandle: tgtHandle,
        label: existingRel.label,
        tagIds: existingRel.tagIds,
        direction: existingRel.direction,
        color: existingRel.color,
        lineStyle: existingRel.lineStyle,
        memo: existingRel.memo,
      });

      onSelectEntityKey(`rel:${relId}`);
      setDragFeedbackToast(`関係線「${existingRel.label}」の結合場所を付け替えました`);
      setTimeout(() => setDragFeedbackToast(null), 2800);
    },
    [
      actor,
      currentBundle,
      myPrivateNotes,
      onSelectEntityKey,
      resolveNodeEndpoint,
      savePrivatePersonNote,
      upsertRelationship,
    ]
  );

  // 自動整列の実行
  const handleAutoLayout = async () => {
    if (!currentBundle || !activeDiagram || !permissions.isEditor) return;
    const nextPositions = computeAutoLayoutPositions(
      activeDiagram.viewMode,
      currentBundle.groups,
      currentBundle.people,
      currentBundle.memberships,
      currentBundle.relationships,
      activeDiagram.collapsedGroupIds
    );
    await updateMultipleNodePositions(activeDiagram.id, nextPositions);
  };

  // PNG書き出し（図全体が丁度入るサイズ＋左上にプロジェクト名＋結合点や操作UIを除外）
  const handleExportPng = async () => {
    if (!canvasWrapperRef.current || !activeDiagram || !currentBundle) return;
    setIsExportingPng(true);
    try {
      const viewportEl = canvasWrapperRef.current.querySelector(
        '.react-flow__viewport'
      ) as HTMLElement | null;
      if (!viewportEl) return;

      // 全ノードのキャンバス絶対座標と実寸サイズから全体のバウンディングボックスを算出
      const nodeMap = new Map(nodes.map((n) => [n.id, n]));
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      for (const n of nodes) {
        let absX = n.position.x;
        let absY = n.position.y;
        let currParentId = n.parentId;
        while (currParentId) {
          const p = nodeMap.get(currParentId);
          if (!p) break;
          absX += p.position.x;
          absY += p.position.y;
          currParentId = p.parentId;
        }

        const domNode = canvasWrapperRef.current.querySelector(
          `.react-flow__node[data-id="${CSS.escape(n.id)}"]`
        ) as HTMLElement | null;

        const w =
          domNode?.offsetWidth ||
          (n.style?.width as number) ||
          (n.data?.width as number) ||
          (n.type === 'personNode' ? 340 : 190);
        const h =
          domNode?.offsetHeight ||
          (n.style?.height as number) ||
          (n.data?.height as number) ||
          (n.type === 'personNode' ? 140 : 88);

        minX = Math.min(minX, absX);
        minY = Math.min(minY, absY);
        maxX = Math.max(maxX, absX + w);
        maxY = Math.max(maxY, absY + h);
      }

      if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
        minX = 0;
        minY = 0;
        maxX = 960;
        maxY = 640;
      }

      const padding = 36;
      const headerHeight = 48;
      const contentWidth = Math.max(480, Math.ceil(maxX - minX + padding * 2));
      const contentHeight = Math.max(320, Math.ceil(maxY - minY + padding * 2));
      const pixelRatio = 2;

      const viewportDataUrl = await toPng(viewportEl, {
        backgroundColor: 'transparent',
        width: contentWidth,
        height: contentHeight,
        pixelRatio,
        cacheBust: false,
        filter: (domNode) => {
          if (
            domNode instanceof HTMLElement &&
            domNode.classList?.contains('react-flow__handle')
          ) {
            return false;
          }
          return true;
        },
        style: {
          width: `${contentWidth}px`,
          height: `${contentHeight}px`,
          transform: `translate(${-minX + padding}px, ${-minY + padding}px) scale(1)`,
          transformOrigin: '0 0',
        },
      });

      // オフスクリーンCanvasに背景＋左上のプロジェクト名＋相関図全体を合成
      const totalWidth = contentWidth;
      const totalHeight = contentHeight + headerHeight;
      const outCanvas = document.createElement('canvas');
      outCanvas.width = totalWidth * pixelRatio;
      outCanvas.height = totalHeight * pixelRatio;
      const ctx = outCanvas.getContext('2d');
      if (!ctx) return;

      ctx.scale(pixelRatio, pixelRatio);

      // 背景塗りつぶし
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, totalWidth, totalHeight);

      // ドットグリッド背景を描画
      ctx.fillStyle = '#cbd5e1';
      for (let gx = 16; gx < totalWidth; gx += 20) {
        for (let gy = 16; gy < totalHeight; gy += 20) {
          ctx.beginPath();
          ctx.arc(gx, gy, 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 左上にプロジェクト名を描画
      const projectTitle = currentBundle.project.name || 'プロジェクト';
      ctx.font = '800 18px "Segoe UI", "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif';
      const textMetrics = ctx.measureText(projectTitle);
      const badgePadX = 14;
      const badgeW = textMetrics.width + badgePadX * 2;
      const badgeH = 34;
      const badgeX = 24;
      const badgeY = 14;

      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.textBaseline = 'middle';
      ctx.fillText(projectTitle, badgeX + badgePadX, badgeY + badgeH / 2 + 0.5);

      // 相関図本体を描画
      await new Promise<void>((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          ctx.drawImage(img, 0, headerHeight, contentWidth, contentHeight);
          resolve();
        };
        img.onerror = (e) => reject(e);
        img.src = viewportDataUrl;
      });

      const finalDataUrl = outCanvas.toDataURL('image/png');
      const link = document.createElement('a');
      const safeName = `${projectTitle}_${activeDiagram.name}`.replace(
        /[\\/:*?"<>|\s]+/g,
        '_'
      );
      link.download = `kizunamap_${safeName}.png`;
      link.href = finalDataUrl;
      link.click();
    } catch (err) {
      console.error('PNG書き出しに失敗しました:', err);
    } finally {
      setIsExportingPng(false);
    }
  };

  if (!currentBundle || !activeDiagram) return null;

  const filterCfg = activeDiagram.filterConfig;
  const selectedGroupIdsUi: string[] =
    filterCfg?.selectedGroupIds && filterCfg.selectedGroupIds.length > 0
      ? filterCfg.selectedGroupIds
      : filterCfg?.focusedGroupId
      ? [filterCfg.focusedGroupId]
      : [];
  const selectedRoleIdsUi = filterCfg?.selectedRoleIds ?? [];
  const selectedSkillIdsUi = filterCfg?.selectedSkillIds ?? [];
  const selectedInterestIdsUi = filterCfg?.selectedInterestIds ?? [];
  const selectedRelTagIdsUi = filterCfg?.selectedRelationTagIds ?? [];
  const activeFilterCount =
    selectedGroupIdsUi.length +
    selectedRoleIdsUi.length +
    selectedSkillIdsUi.length +
    selectedInterestIdsUi.length +
    selectedRelTagIdsUi.length;

  const toggleFilterId = (
    key:
      | 'selectedGroupIds'
      | 'selectedRoleIds'
      | 'selectedSkillIds'
      | 'selectedInterestIds'
      | 'selectedRelationTagIds',
    current: string[],
    id: string
  ) => {
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    updateDiagram(activeDiagram.id, {
      filterConfig: {
        ...activeDiagram.filterConfig,
        ...(key === 'selectedGroupIds' ? { focusedGroupId: null } : {}),
        [key]: next,
      },
    });
  };

  const clearAllFilters = () => {
    updateDiagram(activeDiagram.id, {
      filterConfig: {
        ...activeDiagram.filterConfig,
        focusedGroupId: null,
        selectedGroupIds: [],
        selectedRoleIds: [],
        selectedSkillIds: [],
        selectedInterestIds: [],
        selectedRelationTagIds: [],
      },
    });
  };

  const filterSections: {
    title: string;
    key:
      | 'selectedGroupIds'
      | 'selectedRoleIds'
      | 'selectedSkillIds'
      | 'selectedInterestIds'
      | 'selectedRelationTagIds';
    selected: string[];
    items: { id: string; name: string; color?: string }[];
  }[] = [
    {
      title: 'グループ',
      key: 'selectedGroupIds',
      selected: selectedGroupIdsUi,
      items: sortGroupsHierarchically(currentBundle.groups).map((g) => ({
        id: g.id,
        name: formatGroupHierarchyName(g, currentBundle.groups, { preferShortName: true }),
        color: g.color,
      })),
    },
    {
      title: 'ロール（役割）',
      key: 'selectedRoleIds',
      selected: selectedRoleIdsUi,
      items: currentBundle.project.roleTags,
    },
    {
      title: 'スキル',
      key: 'selectedSkillIds',
      selected: selectedSkillIdsUi,
      items: currentBundle.project.skillTags,
    },
    {
      title: '関心・やってみたいテーマ',
      key: 'selectedInterestIds',
      selected: selectedInterestIdsUi,
      items: currentBundle.project.interestTags ?? [],
    },
    {
      title: '関係タグ',
      key: 'selectedRelationTagIds',
      selected: selectedRelTagIdsUi,
      items: currentBundle.project.relationTags,
    },
  ];
  const myLinkedPerson = currentBundle.people.find(
    (p) => actor.uid && p.linkedUid === actor.uid
  );
  const canInteractOnCanvas = permissions.isEditor || Boolean(myLinkedPerson);

  const isArrowsVisible =
    activeDiagram.viewMode === 'mixed'
      ? Boolean(activeDiagram.filterConfig?.showMixedArrows)
      : activeDiagram.filterConfig?.showRelationships !== false;

  const handleToggleArrows = () => {
    if (activeDiagram.viewMode === 'mixed') {
      updateDiagram(activeDiagram.id, {
        filterConfig: {
          ...activeDiagram.filterConfig,
          showMixedArrows: !activeDiagram.filterConfig?.showMixedArrows,
        },
      });
    } else {
      updateDiagram(activeDiagram.id, {
        filterConfig: {
          ...activeDiagram.filterConfig,
          showRelationships: activeDiagram.filterConfig?.showRelationships === false,
        },
      });
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-50 overflow-hidden">
      {/* 1. 相関図タブバー（〇〇中心の表記を無くしてコンパクト化・ダブルクリックでタブ名変更） */}
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100/90 px-2.5 pt-1 gap-2 overflow-x-auto">
        <div className="flex items-center gap-1 overflow-x-auto">
          {currentBundle.diagrams.map((diag) => {
            const isActive = diag.id === activeDiagram.id;
            const cleanTabName =
              diag.name
                .replace(/[（(](所属中心|人中心|グループ中心|所属|人|グループ)[)）]/g, '')
                .trim() || diag.name;

            return (
              <div
                key={diag.id}
                onClick={() => setActiveDiagramId(diag.id)}
                onDoubleClick={() => {
                  if (permissions.isEditor) {
                    setEditingTabId(diag.id);
                    setDiagramTitleDraft(cleanTabName);
                  }
                }}
                title={
                  permissions.isEditor
                    ? 'クリックで切替 / ダブルクリックでタブ名変更'
                    : 'クリックでタブ切替'
                }
                className={`group flex items-center gap-1.5 rounded-t-lg px-2.5 py-1.5 text-xs font-bold cursor-pointer border-t border-x transition select-none whitespace-nowrap ${
                  isActive
                    ? 'bg-white text-indigo-700 border-slate-200 shadow-2xs'
                    : 'bg-slate-200/60 text-slate-600 border-transparent hover:bg-slate-200 hover:text-slate-900'
                }`}
              >
                {diag.viewMode === 'calendar' ? (
                  <Calendar size={12} className={isActive ? 'text-indigo-600' : 'text-slate-400'} />
                ) : (
                  <Network size={12} className={isActive ? 'text-indigo-600' : 'text-slate-400'} />
                )}
                {editingTabId === diag.id && permissions.isEditor ? (
                  <input
                    type="text"
                    autoFocus
                    value={diagramTitleDraft}
                    onChange={(e) => setDiagramTitleDraft(e.target.value)}
                    onBlur={() => {
                      if (diagramTitleDraft.trim()) {
                        updateDiagram(diag.id, { name: diagramTitleDraft.trim() });
                      }
                      setEditingTabId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === 'Escape') {
                        if (e.key === 'Enter' && diagramTitleDraft.trim()) {
                          updateDiagram(diag.id, { name: diagramTitleDraft.trim() });
                        }
                        setEditingTabId(null);
                      }
                    }}
                    onClick={(e) => e.stopPropagation()}
                    className="w-28 rounded border border-indigo-400 bg-white px-1 py-0 text-xs font-bold text-slate-900 focus:outline-none"
                  />
                ) : (
                  <span>{cleanTabName}</span>
                )}

                {permissions.isEditor && isActive && (
                  <div className="flex items-center gap-0.5 ml-0.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        duplicateDiagram(diag.id);
                      }}
                      className="p-0.5 text-slate-400 hover:text-indigo-600 rounded"
                      title="この図を複製"
                    >
                      <Copy size={11} />
                    </button>
                    {currentBundle.diagrams.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteDiagId(diag.id);
                        }}
                        className="p-0.5 text-slate-400 hover:text-rose-600 rounded"
                        title="この図を削除"
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {permissions.isEditor && (
            <button
              type="button"
              onClick={() =>
                createDiagram(
                  `相関図タブ ${currentBundle.diagrams.length + 1}`,
                  '',
                  'mixed'
                )
              }
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-slate-600 hover:bg-slate-200/80 mb-0.5"
            >
              <Plus size={13} /> タブ追加
            </button>
          )}
        </div>

        {confirmDeleteDiagId && (
          <div className="flex items-center gap-2 bg-rose-50 border border-rose-200 px-3 py-1 rounded-lg mb-1 text-xs">
            <span className="font-bold text-rose-800">
              この図タブを削除しますか？（人物やグループ自体は削除されません）
            </span>
            <button
              type="button"
              onClick={async () => {
                await deleteDiagram(confirmDeleteDiagId);
                setConfirmDeleteDiagId(null);
              }}
              className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-bold text-white"
            >
              削除する
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteDiagId(null)}
              className="rounded bg-white border border-slate-300 px-2 py-0.5 text-[11px]"
            >
              キャンセル
            </button>
          </div>
        )}
      </div>

      {/* 2. ツールバー（全表示モード共通・スマホ縦画面は横スクロール1行ずつで縦幅を節約） */}
      <div className="bg-white border-b border-slate-200 px-2 sm:px-3 py-1.5 space-y-1.5 shrink-0">
        {/* 1行目：図モード切替 ＋ グループ絞り込み・元に戻す・自動整列・PNG書き出し */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-1.5 sm:gap-2">
          <div className="flex sm:inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200 overflow-x-auto max-w-full flex-nowrap">
            {(
              [
                { id: 'mixed', label: '初期画面（所属中心）', shortLabel: '初期画面', icon: GitBranch },
                { id: 'people', label: '人物図（人中心）', shortLabel: '人物図', icon: Users },
                { id: 'groups', label: 'グループ図（グループ中心）', shortLabel: 'グループ図', icon: Network },
                { id: 'calendar', label: 'グループカレンダー', shortLabel: 'カレンダー', icon: Calendar },
              ] as const
            ).map((m) => {
              const Icon = m.icon;
              const active = activeDiagram.viewMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() =>
                    updateDiagram(activeDiagram.id, {
                      viewMode: m.id as DiagramViewMode,
                    })
                  }
                  className={`inline-flex items-center gap-1 rounded-lg px-2 sm:px-2.5 py-1 text-xs font-extrabold transition whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  data-testid={`viewmode-${m.id}`}
                >
                  <Icon size={13} />
                  <span className="sm:hidden">{m.shortLabel}</span>
                  <span className="hidden sm:inline">{m.label}</span>
                </button>
              );
            })}
          </div>

          {activeDiagram.viewMode !== 'calendar' && (
          <div className="flex items-center gap-1.5 flex-nowrap sm:flex-wrap overflow-x-auto sm:overflow-visible pb-0.5 sm:pb-0">
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setShowFilterPanel((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-xs font-bold transition whitespace-nowrap ${
                  activeFilterCount > 0
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
                data-testid="filter-button"
              >
                <Filter size={13} />
                絞り込み{activeFilterCount > 0 ? `（${activeFilterCount}）` : ''}
              </button>

              {showFilterPanel && (
                <>
                  <div
                    className="fixed inset-0 z-40 sm:hidden bg-slate-900/25"
                    onClick={() => setShowFilterPanel(false)}
                  />
                  <div className="fixed inset-x-3 top-28 sm:absolute sm:inset-auto sm:right-0 sm:top-full sm:mt-1 z-50 sm:w-[360px] max-h-[70dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl p-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-slate-900">
                      絞り込み（複数選択可・カテゴリ内はいずれか／カテゴリ間は両方）
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowFilterPanel(false)}
                      className="rounded p-0.5 text-slate-500 hover:bg-slate-100"
                    >
                      <X size={14} />
                    </button>
                  </div>

                  {filterSections.map((sec) => (
                    <div key={sec.key} className="space-y-1">
                      <div className="text-[11px] font-extrabold text-slate-500">
                        {sec.title}
                        {sec.selected.length > 0 ? `（${sec.selected.length}件選択中）` : ''}
                      </div>
                      {sec.items.length === 0 ? (
                        <div className="text-[11px] text-slate-400">登録がありません</div>
                      ) : (
                        <div className="space-y-1">
                          {sec.items.map((it) => {
                            const checked = sec.selected.includes(it.id);
                            return (
                              <label
                                key={it.id}
                                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-bold cursor-pointer ${
                                  checked
                                    ? 'border-indigo-400 bg-indigo-50 text-indigo-800'
                                    : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleFilterId(sec.key, sec.selected, it.id)}
                                />
                                {it.color && (
                                  <span
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: it.color }}
                                  />
                                )}
                                <span className="truncate">{it.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}

                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      disabled={activeFilterCount === 0}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      すべて解除
                    </button>
                  </div>
                </div>
                </>
              )}
            </div>

            {permissions.isEditor && (
              <>
                <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 shrink-0">
                  <button
                    type="button"
                    disabled={!canUndo}
                    onClick={undoLastAction}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-35 whitespace-nowrap"
                  >
                    <Undo2 size={13} /> 元に戻す
                  </button>
                  <button
                    type="button"
                    disabled={!canRedo}
                    onClick={redoLastAction}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-35 whitespace-nowrap"
                  >
                    <Redo2 size={13} /> やり直す
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleAutoLayout}
                  className="inline-flex items-center gap-1 rounded-xl bg-indigo-50 border border-indigo-200 px-2.5 py-1 text-xs font-bold text-indigo-700 hover:bg-indigo-100 transition whitespace-nowrap shrink-0"
                >
                  <Sparkles size={13} />
                  自動整列
                </button>
              </>
            )}

            <button
              type="button"
              disabled={isExportingPng}
              onClick={handleExportPng}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-2.5 py-1 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Camera size={13} />
              {isExportingPng ? 'PNG出力中...' : 'PNG書き出し'}
            </button>
          </div>
          )}
        </div>

        {/* 2行目：カード表示・コンパクト表示 ＋ 移動・つなぐ ＋ 矢印表示（スマホ横スクロール対応） */}
        {activeDiagram.viewMode !== 'calendar' && (
        <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 sm:gap-2 overflow-x-auto pb-0.5 sm:pb-0">
          {/* カードスタイル切替（全モード共通配置） */}
          <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200 shrink-0">
            {(
              [
                { id: 'card', label: 'カード表示', icon: LayoutList },
                { id: 'compact', label: 'コンパクト表示', icon: LayoutGrid },
              ] as const
            ).map((st) => {
              const Icon = st.icon;
              const active = activeDiagram.nodeStyle === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() =>
                    updateDiagram(activeDiagram.id, {
                      nodeStyle: st.id as NodeDisplayStyle,
                    })
                  }
                  className={`inline-flex items-center gap-1 rounded-lg px-2 sm:px-2.5 py-1 text-xs font-bold transition whitespace-nowrap ${
                    active
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  data-testid={`nodestyle-${st.id}`}
                >
                  <Icon size={13} />
                  <span>{st.label}</span>
                </button>
              );
            })}
          </div>

          {/* 移動 / つなぐ（関係線作成）切替（キャンバス上からツールバー2行目へ統合） */}
          <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200 shrink-0">
            <button
              type="button"
              onClick={() => setInteractionMode('move')}
              className={`inline-flex items-center gap-1 rounded-lg px-2 sm:px-2.5 py-1 text-xs font-extrabold transition whitespace-nowrap ${
                interactionMode === 'move'
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MousePointerClick size={13} /> 移動 / 所属ドラッグ
            </button>
            <button
              type="button"
              disabled={!canInteractOnCanvas}
              onClick={() => setInteractionMode('connect')}
              className={`inline-flex items-center gap-1 rounded-lg px-2 sm:px-2.5 py-1 text-xs font-extrabold transition disabled:opacity-40 whitespace-nowrap ${
                interactionMode === 'connect'
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Link2 size={13} /> つなぐ（関係線作成）
            </button>
          </div>

          {/* 矢印表示（ON/OFF・初期画面はデフォルトOFF） */}
          <button
            type="button"
            onClick={handleToggleArrows}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 sm:px-3 py-1 text-xs font-extrabold transition whitespace-nowrap shrink-0 ${
              isArrowsVisible
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                : 'bg-slate-100 text-slate-600 border-slate-200 hover:text-slate-900'
            }`}
            data-testid="toggle-arrows-btn"
          >
            <Link2 size={13} />
            <span>矢印表示：{isArrowsVisible ? 'ON' : 'OFF'}</span>
          </button>

          {/* 人物図専用：グループ所属をエッジ線として結ぶトグル */}
          {activeDiagram.viewMode === 'people' && (
            <button
              type="button"
              onClick={() =>
                updateDiagram(activeDiagram.id, {
                  filterConfig: {
                    ...activeDiagram.filterConfig,
                    showPersonGroupEdges: !activeDiagram.filterConfig?.showPersonGroupEdges,
                  },
                })
              }
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 sm:px-3 py-1 text-xs font-extrabold transition whitespace-nowrap shrink-0 ${
                activeDiagram.filterConfig?.showPersonGroupEdges
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                  : 'bg-slate-100 text-slate-600 border-slate-200 hover:text-slate-900'
              }`}
              data-testid="toggle-person-group-edges-btn"
            >
              <GitBranch size={13} />
              <span>
                グループ所属線：{activeDiagram.filterConfig?.showPersonGroupEdges ? 'ON' : 'OFF'}
              </span>
            </button>
          )}

          {selectedEntityKey && (
            <button
              type="button"
              onClick={() => onSelectEntityKey(null)}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-900 text-white px-2.5 py-1 text-xs font-bold shadow-2xs hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <X size={13} /> 選択解除
            </button>
          )}
        </div>
        )}
      </div>

      {/* 3. キャンバス領域（グループカレンダーモード時はGoogleカレンダー統合ビューを表示） */}
      {activeDiagram.viewMode === 'calendar' ? (
        <GroupCalendarView
          onOpenGroupDetail={onOpenGroupDetail}
          onOpenGroupEditor={onOpenGroupEditor}
        />
      ) : (
      <div
        ref={canvasWrapperRef}
        onContextMenu={(e) => e.preventDefault()}
        className="relative flex-1 w-full h-full"
      >
        {/* ドラッグ移動・コピー完了トースト */}
        {dragFeedbackToast && (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-30 rounded-xl bg-slate-900 text-white px-4 py-2 text-xs font-bold shadow-lg border border-slate-700">
            {dragFeedbackToast}
          </div>
        )}

        {/* 左下ガイドバー（現在の図モードに応じた操作説明・スマホ画面では隠してキャンバスを広く保つ） */}
        <div className="hidden sm:flex absolute bottom-3 left-3 z-10 flex-wrap items-center gap-3 rounded-xl bg-white/95 backdrop-blur-xs px-3.5 py-2 text-[11px] font-semibold text-slate-700 shadow-sm border border-slate-200">
          {activeDiagram.viewMode === 'mixed' && (
            <>
              <span className="font-extrabold text-indigo-700">【初期画面：所属中心】</span>
              <span>クリック＝フォーカス / <strong>ダブルクリック＝詳細表示</strong></span>
              {permissions.isEditor && (
                <>
                  <span>/</span>
                  <span>別枠へドラッグ＝<strong>所属移動</strong></span>
                  <span>/</span>
                  <span className="text-emerald-700 font-bold">
                    Ctrl+ドラッグ＝<strong>所属コピー（兼務）</strong>
                  </span>
                </>
              )}
            </>
          )}
          {activeDiagram.viewMode === 'people' && (
            <>
              <span className="font-extrabold text-indigo-700">【人物図：人中心】</span>
              <span>クリック＝選択 / <strong>ダブルクリック＝詳細・編集</strong> / <strong>線を選択して端点を四方へドラッグ＝結合場所の付け替え</strong></span>
            </>
          )}
          {activeDiagram.viewMode === 'groups' && (
            <>
              <span className="font-extrabold text-indigo-700">【グループ図：グループ中心】</span>
              <span>クリック＝選択 / <strong>ダブルクリック＝詳細・編集</strong> / <strong>線を選択して端点を四方へドラッグ＝結合場所の付け替え</strong></span>
            </>
          )}
        </div>

        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeDrag={handleNodeDrag}
          onNodeDragStop={handleNodeDragStop}
          onConnect={handleConnect}
          onReconnect={handleReconnect}
          edgesReconnectable={canInteractOnCanvas}
          reconnectRadius={24}
          connectionRadius={36}
          connectionMode={ConnectionMode.Loose}
          onEdgeClick={(e, edge) => {
            e.stopPropagation();
            if (!edge.id.startsWith('rel:')) return;
            const relId = edge.id.replace('rel:', '').split('__')[0];
            const rel = currentBundle.relationships.find((r) => r.id === relId);
            const now = Date.now();
            const prev = lastEdgeTapRef.current;
            lastEdgeTapRef.current = { edgeId: edge.id, time: now };

            if (prev.edgeId === edge.id && now - prev.time < 330) {
              if (rel && canManageRelationship(actor, rel, currentBundle)) {
                onOpenRelationshipEditor(relId);
              }
            } else {
              onSelectEntityKey(`rel:${relId}`);
            }
          }}
          onEdgeDoubleClick={(e, edge) => {
            e.stopPropagation();
            if (edge.id.startsWith('rel:')) {
              const relId = edge.id.replace('rel:', '').split('__')[0];
              const rel = currentBundle.relationships.find((r) => r.id === relId);
              if (rel && canManageRelationship(actor, rel, currentBundle)) {
                onOpenRelationshipEditor(relId);
              }
            }
          }}
          onPaneClick={() => onSelectEntityKey(null)}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          zIndexMode="manual"
          elevateNodesOnSelect={false}
          elevateEdgesOnSelect={false}
          fitView
          fitViewOptions={{ padding: 0.14 }}
          minZoom={0.15}
          maxZoom={2}
        >
          <Background color="#cbd5e1" gap={20} size={1} />
          <Controls position="bottom-right" />
          <MiniMap
            position="top-right"
            pannable
            zoomable
            className="hidden sm:block !bg-white/90 !border !border-slate-200 !rounded-xl !shadow-sm"
          />
        </ReactFlow>
      </div>
      )}
    </div>
  );
};
