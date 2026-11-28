import type { SVGProps } from "react";
import {
	Archive,
	ArrowUp,
	BarChart2,
	Brain,
	Check,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	ChevronUp,
	Copy,
	Download,
	Ellipsis,
	Eye,
	FileText,
	Folder,
	FolderOpen,
	GitBranch,
	GripVertical,
	Info,
	LayoutGrid,
	Loader2,
	Minus,
	PanelLeftClose,
	PanelLeftOpen,
	Paperclip,
	Pencil,
	Pin,
	Plus,
	RefreshCw,
	Search,
	Settings,
	Sparkles,
	Square,
	Terminal,
	Trash2,
	Undo2,
	Wrench,
	X,
	Zap,
	type LucideProps,
} from "lucide-react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

const STROKE = 1.75;

function lucide(
	Icon: React.ComponentType<LucideProps>,
	{ size = 16, strokeWidth = STROKE, ...rest }: IconProps,
) {
	return <Icon size={size} strokeWidth={Number(strokeWidth)} {...(rest as LucideProps)} />;
}

export function PlusIcon(props: IconProps) {
	return lucide(Plus, props);
}

export function SearchIcon(props: IconProps) {
	return lucide(Search, props);
}

export function SettingsIcon(props: IconProps) {
	return lucide(Settings, props);
}

export function FolderIcon(props: IconProps) {
	return lucide(Folder, props);
}

export function ChevronDownIcon(props: IconProps) {
	return lucide(ChevronDown, props);
}

export function ChevronUpIcon(props: IconProps) {
	return lucide(ChevronUp, props);
}

export function ChevronRightIcon(props: IconProps) {
	return lucide(ChevronRight, props);
}

export function ChevronLeftIcon(props: IconProps) {
	return lucide(ChevronLeft, props);
}

export function MoreIcon(props: IconProps) {
	return lucide(Ellipsis, props);
}

export function SendIcon(props: IconProps) {
	return lucide(ArrowUp, props);
}

export function StopIcon(props: IconProps) {
	return lucide(Square, props);
}

export function PaperclipIcon(props: IconProps) {
	return lucide(Paperclip, props);
}

export function XIcon(props: IconProps) {
	return lucide(X, props);
}

export function MinusIcon(props: IconProps) {
	return lucide(Minus, props);
}

/** Exact Windows window-caption maximize square (crisp 1px geometry). */
export function MaximizeIcon({ size = 16, ...props }: IconProps) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={1.5}
			strokeLinecap="round"
			strokeLinejoin="round"
			{...props}
		>
			<rect x="6.5" y="6.5" width="11" height="11" rx="0.5" />
		</svg>
	);
}

/** Exact Windows window-caption restore overlapping squares. */
export function RestoreWindowIcon({ size = 16, ...props }: IconProps) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={1.5}
			strokeLinecap="round"
			strokeLinejoin="round"
			{...props}
		>
			<rect x="8.5" y="8.5" width="9" height="9" rx="0.5" />
			<path d="M15.5 8.5v-2h-9v9h2" />
		</svg>
	);
}

export function CopyIcon(props: IconProps) {
	return lucide(Copy, props);
}

export function CheckIcon(props: IconProps) {
	return lucide(Check, props);
}

/** 左旋箭头，语义为“撤回上一条用户消息” */
export function UndoIcon(props: IconProps) {
	return lucide(Undo2, props);
}

export function TrashIcon(props: IconProps) {
	return lucide(Trash2, props);
}

export function ArchiveIcon(props: IconProps) {
	return lucide(Archive, props);
}

/** 齿轮：设置 */
export function GearIcon(props: IconProps) {
	return lucide(Settings, props);
}

export function RefreshIcon(props: IconProps) {
	return lucide(RefreshCw, props);
}

export function FolderOpenIcon(props: IconProps) {
	return lucide(FolderOpen, props);
}

export function EditIcon(props: IconProps) {
	return lucide(Pencil, props);
}

export function BranchIcon(props: IconProps) {
	return lucide(GitBranch, props);
}

export function LoaderIcon(props: IconProps) {
	return lucide(Loader2, props);
}

export function TerminalIcon(props: IconProps) {
	return lucide(Terminal, props);
}

export function FileIcon(props: IconProps) {
	return lucide(FileText, props);
}

export function GridIcon(props: IconProps) {
	return lucide(LayoutGrid, props);
}

export function PanelLeftCloseIcon(props: IconProps) {
	return lucide(PanelLeftClose, props);
}

export function PanelLeftOpenIcon(props: IconProps) {
	return lucide(PanelLeftOpen, props);
}

export function BoltIcon(props: IconProps) {
	return lucide(Zap, props);
}

export function SparkleIcon(props: IconProps) {
	return lucide(Sparkles, props);
}

export function GripVerticalIcon(props: IconProps) {
	return lucide(GripVertical, props);
}

export function WrenchIcon(props: IconProps) {
	return lucide(Wrench, props);
}

export function DownloadIcon(props: IconProps) {
	return lucide(Download, props);
}

export function BarChartIcon(props: IconProps) {
	return lucide(BarChart2, props);
}

export function BrainIcon(props: IconProps) {
	return lucide(Brain, props);
}

export function PinIcon(props: IconProps) {
	return lucide(Pin, props);
}

export function InfoIcon(props: IconProps) {
	return lucide(Info, props);
}

export function EyeIcon(props: IconProps) {
	return lucide(Eye, props);
}
