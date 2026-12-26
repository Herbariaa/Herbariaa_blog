import rss, { type RSSFeedItem } from "@astrojs/rss";
import I18nKey from "@i18n/i18nKey";
import { i18n } from "@i18n/translation";
import { getSortedPosts } from "@utils/content-utils";
import { formatDateI18nWithTime } from "@utils/date-utils";
import { url } from "@utils/url-utils";
import type { APIContext } from "astro";
import { siteConfig } from "@/config";
import pkg from "../../package.json";

// Summary-only feed with the latest posts. Rendering every note in full produced
// a feed larger than 12 MB, which is hostile to readers, bots and build memory.
const RECENT_POSTS = 20;

function stripInvalidXmlChars(str: string): string {
	return str.replace(
		// biome-ignore lint/suspicious/noControlCharactersInRegex: https://www.w3.org/TR/xml/#charsets
		/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\uFDD0-\uFDEF\uFFFE\uFFFF]/g,
		"",
	);
}

export async function GET(context: APIContext) {
	const blog = await getSortedPosts();
	const recent = blog
		.slice()
		.sort(
			(a, b) =>
				new Date(b.data.published).getTime() - new Date(a.data.published).getTime(),
		)
		.slice(0, RECENT_POSTS);

	const feedItems: RSSFeedItem[] = recent.map((post) => ({
		title: post.data.title,
		pubDate: post.data.published,
		description: stripInvalidXmlChars(
			post.data.password
				? i18n(I18nKey.passwordProtectedRss)
				: post.data.description || "",
		),
		link: url(`/posts/${post.id}/`),
	}));

	return rss({
		title: siteConfig.title,
		description: siteConfig.subtitle || "No description",
		site: context.site ?? "https://herbaria.blog",
		customData: `<templateTheme>Firefly</templateTheme>
		<templateThemeVersion>${pkg.version}</templateThemeVersion>
		<templateThemeUrl>https://github.com/CuteLeaf/Firefly</templateThemeUrl>
		<lastBuildDate>${formatDateI18nWithTime(new Date())}</lastBuildDate>`,
		items: feedItems,
	});
}
