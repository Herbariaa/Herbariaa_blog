// 侧边栏组件类型定义
export type WidgetComponentType = "profile" | "categories" | "tags" | "sidebarToc";

export type WidgetComponentConfig = {
	type: WidgetComponentType;
	enable: boolean;
	showTitle?: boolean;
	position: "top" | "sticky";
	showOnPostPage?: boolean;
	hideOnNonPostPage?: boolean;
	specificConfig?: WidgetSpecificConfig;
	customProps?: Record<string, unknown>;
};

export type MobileBottomComponentConfig = {
	type: WidgetComponentType;
	enable: boolean;
	showTitle?: boolean;
	showOnPostPage?: boolean;
	hideOnNonPostPage?: boolean;
	specificConfig?: WidgetSpecificConfig;
	customProps?: Record<string, unknown>;
};

export type WidgetSpecificConfig = {
	hidden?: ("mobile" | "tablet" | "desktop")[];
	collapseThreshold?: number;
};

export type SidebarLayoutConfig = {
	enable: boolean;
	position: "left" | "right" | "both";
	tabletSidebar?: "left" | "right";
	hideSidebarOnPostPage?: boolean;
	showBothSidebarsOnPostPage?: boolean;
	leftComponents: WidgetComponentConfig[];
	rightComponents: WidgetComponentConfig[];
	mobileBottomComponents: MobileBottomComponentConfig[];
};
