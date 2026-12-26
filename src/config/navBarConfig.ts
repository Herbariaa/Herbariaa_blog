import {
	type NavBarConfig,
	type NavBarLink,
	type NavBarSearchConfig,
	NavBarSearchMethod,
} from "../types/navBarConfig";

// ============================================================================
// 导航栏配置 - 根据顺序动态生成导航栏链接
// NavBar Configuration - Dynamically generate navigation bar links based on order
// ============================================================================
const getDynamicNavBarConfig = (): NavBarConfig => {
	// 基础导航栏链接
	const links: NavBarLink[] = [
		// 主页
		LinkPresets.Home,
	];

	// 文章及其子菜单
	links.push({
		name: "文章",
		url: "#",
		icon: "material-symbols:article",
		children: [
			// 归档
			LinkPresets.Archive,

			// 分类
			LinkPresets.Categories,

			// 标签
			LinkPresets.Tags,
		],
	});

	// 友链
	// links.push(LinkPresets.Friends);

	// 留言板
	// links.push(LinkPresets.Guestbook);

	// 作品：面向求职和招聘方，把开源项目放在一级导航
	links.push({
		name: "作品",
		url: "#",
		icon: "material-symbols:deployed-code",
		children: [
			{
				name: "docrag（RAG 检索与评测）",
				url: "https://github.com/Herbariaa/docrag",
				external: true,
				icon: "material-symbols:article",
			},
			{
				name: "invest-opt-engine（组合优化）",
				url: "https://github.com/Herbariaa/invest-opt-engine",
				external: true,
				icon: "material-symbols:terminal",
			},
			{
				name: "agent-guard（Agent 护栏）",
				url: "https://github.com/Herbariaa/agent-guard",
				external: true,
				icon: "material-symbols:security",
			},
			{
				name: "ai-prod-bench（CUDA / TensorRT / RAG）",
				url: "https://github.com/Herbariaa/ai-prod-bench",
				external: true,
				icon: "material-symbols:monitoring",
			},
			{
				name: "GitHub 主页",
				url: "https://github.com/Herbariaa",
				external: true,
				icon: "fa7-brands:github",
			},
		],
	});

	// 关于
	links.push(LinkPresets.About);


	return { links } as NavBarConfig;
};

// 导航搜索配置
export const navBarSearchConfig: NavBarSearchConfig = {
	method: NavBarSearchMethod.PageFind,
};

// ============================================================================
// 链接预设 - 可自由自定义导航栏链接的名称、图标和URL
// Link Presets - Allows free customization of the name, icon, and URL of navigation bar links
// ============================================================================
export const LinkPresets: Record<string, NavBarLink> = {
	Home: {
		name: "主页",
		url: "/",
		icon: "material-symbols:home",
	},
	Archive: {
		name: "全部",
		url: "/archive/",
		icon: "material-symbols:archive",
	},
	Categories: {
		name: "分类",
		url: "/categories/",
		icon: "material-symbols:folder-open-rounded",
	},
	Tags: {
		name: "标签",
		url: "/tags/",
		icon: "material-symbols:tag-rounded",
	},
	About: {
		name: "关于",
		url: "/about/",
		icon: "material-symbols:person",
	},
};

export const navBarConfig: NavBarConfig = getDynamicNavBarConfig();
