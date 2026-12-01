import { useCallback, useEffect, useMemo, useState } from "react";
import { LoaderCircle, RotateCw, Tag } from "lucide-react";
import type { MessageCatalog } from "../i18n";
import { gitGraphLog, type GitCommitInfo } from "../pi";
import { Button } from "./motion/button";
import { Modal } from "./Modal";
import { cn } from "@/lib/utils";

// ---- lane layout -----------------------------------------------------------
// The graph is drawn cell-wise: every commit owns one row-height SVG cell,
// the lane algorithm decides which vertical lanes pass through it and which
// edges curve into/out of the node. Colors ride on lanes (branch lines), not
// commits, so a branch keeps its hue across the whole graph.

/** Muted hues already in use across the app (provider dots, effort tiers). */
const LANE_COLORS = [
	"#8b5cf6", // violet
	"#0ea5e9", // sky
	"#10b981", // emerald
	"#f59e0b", // amber
	"#ec4899", // pink
	"#6366f1", // indigo
	"#14b8a6", // teal
	"#f97316", // orange
];

/** The graph column is a fixed 68px cell; lanes compress when a wide merge
 *  fan-out needs more of them. */
const GRAPH_W = 68;
const ROW_H = 44;

interface GraphRowData {
	lane: number;
	/** Lanes in existence after this row — widths compress as it grows. */
	laneCount: number;
	isHead: boolean;
	nodeColor: number;
	/** The node's lane continues from the row above. */
	inStraight: boolean;
	/** Lanes curving into the node from the row above (merges). */
	inCurves: Array<{ from: number; color: number }>;
	/** The node's first parent continues below (false on roots). */
	outStraight: boolean;
	/** Lanes curving from the node down to their own lane (merge parents). */
	outCurves: Array<{ to: number; color: number }>;
	/** Unrelated lanes passing straight through this cell. */
	through: Array<{ lane: number; color: number }>;
}

function computeGraphRows(commits: GitCommitInfo[]): GraphRowData[] {
	// Per lane: the hash the lane will meet next (null = free slot), and the
	// color of the branch line occupying it.
	const expected: Array<string | null> = [];
	const laneColor: number[] = [];
	let nextColor = 0;

	const freeLane = () => {
		const l = expected.indexOf(null);
		if (l !== -1) return l;
		expected.push(null);
		laneColor.push(0);
		return expected.length - 1;
	};

	return commits.map((commit) => {
		let lane = expected.indexOf(commit.hash);
		if (lane === -1) {
			// Orphan tip (history truncated at `limit`, or a shallow fetch):
			// start a fresh lane instead of crashing the layout.
			lane = freeLane();
			expected[lane] = commit.hash;
			laneColor[lane] = nextColor++ % LANE_COLORS.length;
		}
		const nodeColor = laneColor[lane];

		const inCurves: GraphRowData["inCurves"] = [];
		const through: GraphRowData["through"] = [];
		for (let l = 0; l < expected.length; l++) {
			if (l === lane || expected[l] == null) continue;
			if (expected[l] === commit.hash) inCurves.push({ from: l, color: laneColor[l] });
			else through.push({ lane: l, color: laneColor[l] });
		}
		const inStraight = expected[lane] === commit.hash;

		// Consume every lane pointing at this commit.
		for (let l = 0; l < expected.length; l++) {
			if (expected[l] === commit.hash) expected[l] = null;
		}

		const outCurves: GraphRowData["outCurves"] = [];
		let outStraight = false;
		commit.parents.forEach((parent, i) => {
			if (i === 0) {
				// First parent inherits the node's lane (and color).
				expected[lane] = parent;
				outStraight = true;
				return;
			}
			let pl = expected.indexOf(parent);
			const isNew = pl === -1 || expected[pl] === null;
			if (isNew) pl = freeLane();
			expected[pl] = parent;
			if (pl === lane) {
				outStraight = true;
			} else {
				if (isNew) laneColor[pl] = nextColor++ % LANE_COLORS.length;
				outCurves.push({ to: pl, color: nodeColor });
			}
		});

		return {
			lane,
			laneCount: expected.length,
			isHead: commit.refs.includes("HEAD"),
			nodeColor,
			inStraight,
			inCurves,
			outStraight,
			outCurves,
			through,
		};
	});
}

// ---- graph cell ------------------------------------------------------------

const laneHex = (i: number) => LANE_COLORS[i % LANE_COLORS.length];

/** Horizontal-tangent S-curve between two points in the cell. */
const curvePath = (x1: number, y1: number, x2: number, y2: number) => {
	const my = (y1 + y2) / 2;
	return `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
};

function GraphCell({ row }: { row: GraphRowData }) {
	const lw = Math.min(15, GRAPH_W / Math.max(1, row.laneCount));
	const x = (l: number) => l * lw + lw / 2;
	const mid = ROW_H / 2;
	return (
		<svg aria-hidden="true" width={GRAPH_W} height={ROW_H} className="absolute left-0 top-0">
			{row.through.map((t) => (
				<line
					key={`t${t.lane}`}
					x1={x(t.lane)}
					x2={x(t.lane)}
					y1={0}
					y2={ROW_H}
					stroke={laneHex(t.color)}
					strokeWidth={1.5}
				/>
			))}
			{row.inStraight && (
				<line
					x1={x(row.lane)}
					x2={x(row.lane)}
					y1={0}
					y2={mid}
					stroke={laneHex(row.nodeColor)}
					strokeWidth={1.5}
				/>
			)}
			{row.inCurves.map((c) => (
				<path
					key={`i${c.from}`}
					d={curvePath(x(c.from), 0, x(row.lane), mid)}
					fill="none"
					stroke={laneHex(c.color)}
					strokeWidth={1.5}
				/>
			))}
			{row.outStraight && (
				<line
					x1={x(row.lane)}
					x2={x(row.lane)}
					y1={mid}
					y2={ROW_H}
					stroke={laneHex(row.nodeColor)}
					strokeWidth={1.5}
				/>
			)}
			{row.outCurves.map((c) => (
				<path
					key={`o${c.to}`}
					d={curvePath(x(row.lane), mid, x(c.to), ROW_H)}
					fill="none"
					stroke={laneHex(row.nodeColor)}
					strokeWidth={1.5}
				/>
			))}
			{row.isHead && (
				<circle
					cx={x(row.lane)}
					cy={mid}
					r={5.5}
					fill="none"
					stroke={laneHex(row.nodeColor)}
					strokeWidth={1.5}
				/>
			)}
			<circle cx={x(row.lane)} cy={mid} r={3} fill={laneHex(row.nodeColor)} />
		</svg>
	);
}

// ---- ref badges ------------------------------------------------------------

const REF_CHIP =
	"inline-flex h-[18px] shrink-0 items-center gap-0.5 rounded-md border px-1.5 font-mono text-[10px] leading-none";

function RefBadges({ refs }: { refs: string[] }) {
	if (refs.length === 0) return null;
	return (
		<span className="flex shrink-0 items-center gap-1">
			{refs.map((ref) => {
				const isHead = ref === "HEAD";
				const isTag = ref.startsWith("tag: ");
				const label = isTag ? ref.slice(5) : ref;
				return (
					<span
						key={ref}
						title={ref}
						className={cn(
							REF_CHIP,
							isHead
								? "border-primary/60 bg-primary/[0.07] font-semibold text-primary"
								: "border-border/70 bg-foreground/[0.04] text-muted-foreground",
						)}
					>
						{isTag ? <Tag className="size-2.5" aria-hidden="true" /> : null}
						{label}
					</span>
				);
			})}
		</span>
	);
}

// ---- dialog ----------------------------------------------------------------

function formatGraphDate(unix: number): string {
	const d = new Date(unix * 1000);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Commit-graph table over the workspace repo, in the vein of ZCode's:
 *  a lane drawing per row plus ref badges, date, author and short hash. */
export function GitGraphDialog({
	open,
	onClose,
	project,
	t,
}: {
	open: boolean;
	onClose: () => void;
	project: string | null;
	t: MessageCatalog;
}) {
	const [rows, setRows] = useState<GitCommitInfo[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);

	const load = useCallback(() => {
		if (!project) return;
		setLoading(true);
		gitGraphLog(project)
			.then((next) => {
				setRows(next);
				setError(null);
			})
			.catch((err) => setError(String(err)))
			.finally(() => setLoading(false));
	}, [project]);

	useEffect(() => {
		if (!open) return;
		setRows(null);
		setError(null);
		load();
	}, [open, load]);

	const graph = useMemo(() => (rows ? computeGraphRows(rows) : []), [rows]);

	return (
		<Modal
			open={open}
			onClose={onClose}
			title={t.chat.gitGraph}
			closeLabel={t.app.close}
			className="git-graph-dialog"
			headerActions={
				<Button
					variant="ghost"
					size="icon"
					className="size-7 shrink-0 rounded-full"
					title={t.chat.gitGraphRefresh}
					aria-label={t.chat.gitGraphRefresh}
					disabled={loading || !project}
					onClick={load}
				>
					{loading ? (
						<LoaderCircle className="size-3.5 animate-spin" />
					) : (
						<RotateCw className="size-3.5" />
					)}
				</Button>
			}
		>
			<div className="git-graph-table">
				<div className="git-graph-head">
					<div>{t.chat.gitGraphColGraph}</div>
					<div>{t.chat.gitGraphColDesc}</div>
					<div>{t.chat.gitGraphColDate}</div>
					<div>{t.chat.gitGraphColAuthor}</div>
					<div>{t.chat.gitGraphColCommit}</div>
				</div>
				<div className="git-graph-body">
					{rows === null && error === null ? (
						<div className="git-graph-empty">
							<LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
						</div>
					) : error !== null ? (
						<div className="git-graph-empty">{error}</div>
					) : rows === null || rows.length === 0 || graph.length === 0 ? (
						<div className="git-graph-empty">{t.chat.gitGraphEmpty}</div>
					) : (
						graph.map((row, i) => {
							const commit = rows[i];
							return (
								<div key={commit.hash} className="git-graph-row">
									<div className="git-graph-cell-graph">
										<GraphCell row={row} />
									</div>
									<div className="flex min-w-0 items-center gap-2">
										<RefBadges refs={commit.refs} />
										<span className="truncate text-[13px] text-foreground">
											{commit.subject}
										</span>
									</div>
									<div className="git-graph-meta tabular-nums">{formatGraphDate(commit.time)}</div>
									<div className="git-graph-meta truncate">{commit.author}</div>
									<div className="git-graph-meta git-graph-hash">{commit.hash.slice(0, 7)}</div>
								</div>
							);
						})
					)}
				</div>
			</div>
		</Modal>
	);
}
