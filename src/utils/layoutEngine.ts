// ============================================================================
// 自動整列＆入れ子（ネスト）コンテナ寸法算出エンジン
// - 初期画面（所属中心 / mixedモード）：大グループ枠の中に小グループ枠と大グループ直下ユーザーを配置
// - グループ図（グループ中心 / groupsモード）：大グループ枠の中に小グループ枠を配置し、メンバー一覧を内蔵
// - 人物図（人中心 / peopleモード）：Dagreによる人物ノードの自動整列
// ============================================================================

import dagre from 'dagre';
import type {
  DiagramViewMode,
  Group,
  Membership,
  NodePosition,
  Person,
  Relationship,
} from '../types/domain';

export interface NestedBoxGeometry {
  width: number;
  height: number;
  defaultRelativePos: NodePosition;
}

export interface NestedLayoutPlan {
  largeGroupBoxes: Record<string, NestedBoxGeometry>;
  smallGroupBoxes: Record<string, NestedBoxGeometry>;
  membershipRelativePositions: Record<string, NodePosition>; // key: `mem:${membershipId}`
  unaffiliatedPositions: Record<string, NodePosition>;       // key: `unaffiliated:${personId}`
}

/**
 * 初期画面（所属中心 / mixed）およびグループ図（groups）向けの入れ子（ネスト）コンテナ寸法と初期相対座標を計算
 */
export function computeNestedGroupLayout(
  viewMode: 'mixed' | 'groups',
  groups: Group[],
  people: Person[],
  memberships: Membership[],
  collapsedGroupIds: string[] = []
): NestedLayoutPlan {
  const collapsedSet = new Set(collapsedGroupIds);
  const largeGroups = groups.filter((g) => g.kind === 'large');
  const smallGroups = groups.filter((g) => g.kind === 'small');

  const largeGroupBoxes: Record<string, NestedBoxGeometry> = {};
  const smallGroupBoxes: Record<string, NestedBoxGeometry> = {};
  const membershipRelativePositions: Record<string, NodePosition> = {};
  const unaffiliatedPositions: Record<string, NodePosition> = {};

  // 1. 各小グループのサイズと内部メンバー座標を計算
  for (const sg of smallGroups) {
    const sgMemberships = memberships.filter((m) => m.groupId === sg.id);
    if (viewMode === 'mixed') {
      const count = sgMemberships.length;
      const sgWidth = 248;
      const sgHeight = Math.max(176, 66 + Math.max(1, count) * 116);
      smallGroupBoxes[sg.id] = {
        width: sgWidth,
        height: sgHeight,
        defaultRelativePos: { x: 24, y: 56 },
      };

      sgMemberships.forEach((m, idx) => {
        membershipRelativePositions[`mem:${m.id}`] = {
          x: 28,
          y: 54 + idx * 114,
        };
      });
    } else {
      // groups モード（メンバーは小グループ枠の中にリストとして内蔵描画）
      const count = sgMemberships.length;
      const sgWidth = 270;
      const sgHeight = Math.max(125, 70 + count * 42);
      smallGroupBoxes[sg.id] = {
        width: sgWidth,
        height: sgHeight,
        defaultRelativePos: { x: 24, y: 56 },
      };
    }
  }

  // 2. 各大グループのサイズと、内部の小グループ座標＋大グループ直下メンバー座標を計算
  let cursorLargeX = 40;
  let maxLargeHeight = 360;

  largeGroups.forEach((lg) => {
    const isCollapsed = collapsedSet.has(lg.id);
    const childSmallGroups = isCollapsed
      ? []
      : smallGroups.filter((sg) => sg.parentGroupId === lg.id);
    const directMemberships = memberships.filter((m) => m.groupId === lg.id);

    if (viewMode === 'mixed') {
      // 左エリアに小グループを横に並べ、右または下エリアに大グループ直下メンバーを縦に並べる（添付図の構造）
      let childCursorX = 24;
      let maxChildBottom = 60;

      childSmallGroups.forEach((sg) => {
        const box = smallGroupBoxes[sg.id];
        if (!box) return;
        box.defaultRelativePos = { x: childCursorX, y: 56 };
        childCursorX += box.width + 24;
        maxChildBottom = Math.max(maxChildBottom, 56 + box.height);
      });

      const directColumnX = childSmallGroups.length > 0 ? childCursorX + 8 : 28;
      const directStartY = childSmallGroups.length > 0 ? 70 : 56;

      directMemberships.forEach((m, idx) => {
        membershipRelativePositions[`mem:${m.id}`] = {
          x: directColumnX,
          y: directStartY + idx * 116,
        };
      });

      const directBottom =
        directMemberships.length > 0
          ? directStartY + directMemberships.length * 116 + 24
          : 120;

      const lgWidth = Math.max(
        340,
        directMemberships.length > 0 ? directColumnX + 224 : childCursorX + 12
      );
      const lgHeight = Math.max(260, maxChildBottom + 28, directBottom);

      largeGroupBoxes[lg.id] = {
        width: lgWidth,
        height: lgHeight,
        defaultRelativePos: { x: cursorLargeX, y: 40 },
      };

      cursorLargeX += lgWidth + 48;
      maxLargeHeight = Math.max(maxLargeHeight, lgHeight);
    } else {
      // groups モード（大グループ直下メンバー一覧を上部に内蔵表示し、その下に小グループ枠を配置）
      const directHeaderHeight = 76 + Math.max(1, directMemberships.length) * 42;
      let childCursorX = 24;
      let maxChildHeight = 0;

      childSmallGroups.forEach((sg) => {
        const box = smallGroupBoxes[sg.id];
        if (!box) return;
        box.defaultRelativePos = { x: childCursorX, y: directHeaderHeight + 16 };
        childCursorX += box.width + 20;
        maxChildHeight = Math.max(maxChildHeight, box.height);
      });

      const lgWidth = Math.max(330, childCursorX + 12);
      const lgHeight =
        childSmallGroups.length > 0
          ? directHeaderHeight + maxChildHeight + 40
          : directHeaderHeight + 24;

      largeGroupBoxes[lg.id] = {
        width: lgWidth,
        height: lgHeight,
        defaultRelativePos: { x: cursorLargeX, y: 40 },
      };

      cursorLargeX += lgWidth + 48;
      maxLargeHeight = Math.max(maxLargeHeight, lgHeight);
    }
  });

  // 3. どのグループにも所属していない未所属メンバーの初期座標（下部エリア）
  const affiliatedPersonIds = new Set(memberships.map((m) => m.personId));
  let unaffiliatedIdx = 0;
  for (const p of people) {
    if (!affiliatedPersonIds.has(p.id)) {
      unaffiliatedPositions[`unaffiliated:${p.id}`] = {
        x: 60 + unaffiliatedIdx * 220,
        y: maxLargeHeight + 90,
      };
      unaffiliatedIdx++;
    }
  }

  return {
    largeGroupBoxes,
    smallGroupBoxes,
    membershipRelativePositions,
    unaffiliatedPositions,
  };
}

/**
 * 自動配置ボタン実行時の座標算出
 */
export function computeAutoLayoutPositions(
  viewMode: DiagramViewMode,
  groups: Group[],
  people: Person[],
  memberships: Membership[],
  relationships: Relationship[],
  collapsedGroupIds: string[] = []
): Record<string, NodePosition> {
  if (viewMode === 'mixed' || viewMode === 'groups') {
    const plan = computeNestedGroupLayout(
      viewMode,
      groups,
      people,
      memberships,
      collapsedGroupIds
    );
    const result: Record<string, NodePosition> = {};
    for (const [lgId, box] of Object.entries(plan.largeGroupBoxes)) {
      result[`group:${lgId}`] = box.defaultRelativePos;
    }
    for (const [sgId, box] of Object.entries(plan.smallGroupBoxes)) {
      result[`group:${sgId}`] = box.defaultRelativePos;
    }
    for (const [memKey, pos] of Object.entries(plan.membershipRelativePositions)) {
      result[memKey] = pos;
    }
    for (const [unKey, pos] of Object.entries(plan.unaffiliatedPositions)) {
      result[unKey] = pos;
    }
    return result;
  }

  // people モード（人中心図）の自動配置
  const g = new dagre.graphlib.Graph();
  g.setGraph({
    rankdir: 'LR',
    nodesep: 90,
    ranksep: 160,
    marginx: 50,
    marginy: 50,
  });
  g.setDefaultEdgeLabel(() => ({}));

  for (const person of people) {
    g.setNode(`person:${person.id}`, {
      width: 340,
      height: 140,
    });
  }

  for (const rel of relationships) {
    if (rel.sourceKind === 'person' && rel.targetKind === 'person') {
      const srcKey = `person:${rel.sourceId}`;
      const tgtKey = `person:${rel.targetId}`;
      if (g.hasNode(srcKey) && g.hasNode(tgtKey)) {
        g.setEdge(srcKey, tgtKey);
      }
    }
  }

  dagre.layout(g);

  const positions: Record<string, NodePosition> = {};
  for (const nodeId of g.nodes()) {
    const nodeWithPos = g.node(nodeId);
    if (nodeWithPos && typeof nodeWithPos.x === 'number' && typeof nodeWithPos.y === 'number') {
      positions[nodeId] = {
        x: Math.round(nodeWithPos.x - (nodeWithPos.width || 320) / 2),
        y: Math.round(nodeWithPos.y - (nodeWithPos.height || 130) / 2),
      };
    }
  }

  return positions;
}

// ============================================================================
// 枠かぶらせ攻撃対策：矩形衝突検出＆自動押し出しエンジン
// - グループ枠を伸ばした際、周囲の他グループや未所属ユーザー・直下メンバーが
//   枠に覆い隠されたり所属しているように見えたりしないよう、外側へ自動押し出しする
// ============================================================================

export interface LayoutRect {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function rectsOverlap(a: LayoutRect, b: LayoutRect, gap = 20): boolean {
  return (
    a.x < b.x + b.width + gap &&
    a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap &&
    a.y + a.height + gap > b.y
  );
}

/**
 * 基準矩形（anchorKey）を固定し、それと重なる他矩形（および連鎖的に重なった矩形）を外側へ押し出す。
 */
export function resolveRectPushoutCollisions(
  rects: LayoutRect[],
  anchorKey: string,
  options?: { gap?: number; minX?: number; minY?: number; maxIterations?: number }
): Record<string, NodePosition> {
  const gap = options?.gap ?? 24;
  const minX = options?.minX ?? -Infinity;
  const minY = options?.minY ?? -Infinity;
  const maxIterations = options?.maxIterations ?? 14;

  const working = rects.map((r) => ({ ...r }));
  const movedKeys = new Set<string>();

  for (let iter = 0; iter < maxIterations; iter++) {
    let anyMoved = false;

    for (let i = 0; i < working.length; i++) {
      for (let j = i + 1; j < working.length; j++) {
        const a = working[i];
        const b = working[j];
        if (!rectsOverlap(a, b, gap)) continue;

        let fixed = a;
        let movable = b;
        if (b.key === anchorKey) {
          fixed = b;
          movable = a;
        }

        const pushRight = fixed.x + fixed.width + gap - movable.x;
        const pushLeft = movable.x + movable.width + gap - fixed.x;
        const pushDown = fixed.y + fixed.height + gap - movable.y;
        const pushUp = movable.y + movable.height + gap - fixed.y;

        const candidates: Array<{ dx: number; dy: number; dist: number }> = [
          { dx: pushRight, dy: 0, dist: Math.abs(pushRight) },
          { dx: 0, dy: pushDown, dist: Math.abs(pushDown) },
        ];
        if (movable.x - pushLeft >= minX) {
          candidates.push({ dx: -pushLeft, dy: 0, dist: Math.abs(pushLeft) });
        }
        if (movable.y - pushUp >= minY) {
          candidates.push({ dx: 0, dy: -pushUp, dist: Math.abs(pushUp) });
        }

        candidates.sort((c1, c2) => c1.dist - c2.dist);
        const best = candidates[0];
        movable.x = Math.max(minX, Math.round(movable.x + best.dx));
        movable.y = Math.max(minY, Math.round(movable.y + best.dy));
        movedKeys.add(movable.key);
        anyMoved = true;
      }
    }

    if (!anyMoved) break;
  }

  const updates: Record<string, NodePosition> = {};
  for (const r of working) {
    if (movedKeys.has(r.key)) {
      updates[r.key] = { x: Math.round(r.x), y: Math.round(r.y) };
    }
  }
  return updates;
}
