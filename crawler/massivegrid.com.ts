import { CheerioCrawler } from "crawlee";
import fs from "fs/promises";
import path from "path";
import { html2markdown } from "../utils/html2text/src/index";
import url2DotMdPath from "../utils/common/url2DotMdPath";
import fileExists from "../utils/common/fileExists";
import getStoragePath from "../utils/common/getStoragePath";

const crawler = new CheerioCrawler({
  maxConcurrency: 2,
  maxRequestsPerMinute: 20,
  maxRequestRetries: 4,
  requestHandlerTimeoutSecs: 30,
  // maxRequestsPerCrawl: 5, // Limit for testing as requested

  // 导航前钩子
  preNavigationHooks: [
    async (crawlingContext) => {
      const { request, log } = crawlingContext;
      log.info(`即将请求: ${request.url}`);

      const targetPath = getStoragePath(url2DotMdPath(request.url));
      if (await fileExists(targetPath)) {
        log.warning(`文件 ${targetPath} 已存在，跳过该请求`);
        request.skipNavigation = true;
      }
    },
  ],

  // 发起请求
  async requestHandler({ request, $, enqueueLinks, log }) {
    // 检查是否为具体的文章页面
    // massivegrid 文章页有 post-content class
    const $content = $(".post-content");
    const isArticle = $content.length > 0;

    if (isArticle) {
      log.info(`Processing Article: ${request.loadedUrl}`);

      // 1. 提取元数据
      const title = $("h1").first().text().trim();

      // 作者 - 网站是组织
      const author = "MassiveGRID";

      // 日期从 post-date class 获取
      const dateRaw = $(".post-date").first().text().trim();
      // 转换日期格式: "Feb 27, 2026" -> "2026-02-27"
      let date = "";
      if (dateRaw) {
        try {
          const dateObj = new Date(dateRaw);
          date = dateObj.toISOString().split("T")[0];
        } catch {
          date = dateRaw;
        }
      }

      // 分类从 post-category 获取
      const categories = $(".post-category")
        .map((_, el) => $(el).text().trim())
        .get()
        .filter((cat) => cat && cat !== "");

      // 描述从 meta description 获取
      const description = $('meta[name="description"]').attr("content") || "";

      // 2. 清理正文中的无关标签
      if ($content.length === 0) {
        log.warning(`Could not find content for ${request.loadedUrl}`);
        return;
      }

      // 复制一份，避免破坏原始 DOM
      const $articleContent = $content.first().clone();
      $articleContent.find("script, style, iframe, noscript").remove();

      const contentHtml = $articleContent.html() || "";

      // 3. 转换为 Markdown
      const markdown = html2markdown(contentHtml, {
        frontmatter: {
          title,
          author,
          date,
          categories,
          description,
          source: request.loadedUrl,
        },
      });

      // 4. 保存文件
      const targetFile = url2DotMdPath(request.loadedUrl!);
      const absolutePath = getStoragePath(targetFile);

      await fs.mkdir(path.dirname(absolutePath), { recursive: true });
      await fs.writeFile(absolutePath, markdown);
      log.info(`Saved to ${absolutePath} (${markdown.length} bytes)`);
    } else {
      log.info(`Processing List/Other Page: ${request.loadedUrl}`);
    }

    // 抓取更多的链接
    await enqueueLinks({
      // massivegrid 文章页 URL 模式: /blog/{slug}/
      regexps: [
        /^https:\/\/www\.massivegrid\.com\/blog\/[^\/]+\/$/,
        /^https:\/\/massivegrid\.com\/blog\/[^\/]+\/$/,
      ],
      // 博客首页和可能的分页
      globs: [
        "https://www.massivegrid.com/blog/",
        "https://www.massivegrid.com/blog/page/*",
        "https://massivegrid.com/blog/",
      ],
    });
  },
});

(async () => {
  // 从博客首页开始
  const startUrl = "https://www.massivegrid.com/blog/";

  // 如果命令行提供了参数，则使用参数
  const startUrls = process.argv[2] ? [process.argv[2]] : [startUrl];

  await crawler.run(startUrls);
})();