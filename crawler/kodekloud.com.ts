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
  requestHandlerTimeoutSecs: 60,
  maxRequestsPerCrawl: 5,

  // 1. 增量爬取逻辑：如果文件已存在，则跳过
  preNavigationHooks: [
    async (crawlingContext) => {
      const { request, log } = crawlingContext;
      const targetPath = getStoragePath(url2DotMdPath(request.url));
      if (await fileExists(targetPath)) {
        log.warning(`File ${targetPath} already exists, skipping.`);
        request.skipNavigation = true;
      }
    },
  ],

  async requestHandler({ request, $, enqueueLinks, log }) {
    // 判定是否为文章页：Ghost 模板通常在文章页有 .gh-article-title 或 .gh-content
    const $title = $("h1.gh-article-title, h1.post-full-title, h1.post-title");
    const isArticle = $title.length > 0 && request.url.includes("/blog/") && !request.url.includes("/blog/page/");

    if (isArticle) {
      log.info(`Processing Article: ${request.loadedUrl}`);

      // 提取标题
      const title = $title.first().text().trim();

      // 提取作者
      const author = $(".gh-article-author a, .post-full-author-name a, .author-name a")
        .first()
        .text()
        .trim() || "KodeKloud Team";

      // 提取日期
      const date = $("time.gh-article-date, time.post-full-meta-date").attr("datetime") ||
        $("time").first().attr("datetime") || "";

      // 提取标签
      const tags = $(".gh-article-tag, .post-full-meta-section a")
        .map((_, el) => $(el).text().trim())
        .get();

      // 提取描述
      const description = $('meta[name="description"]').attr("content") ||
        $('meta[property="og:description"]').attr("content") || "";

      // 2. 定位正文并清理噪声
      // Ghost 常见的正文选择器是 .gh-content 或 .post-full-content
      const $content = $(".gh-content, .post-full-content, .post-content, article.post");

      if ($content.length === 0) {
        log.warning(`Could not find content for ${request.loadedUrl}`);
        return;
      }

      const $articleBody = $content.first().clone();

      // 清理：广告、侧边栏、推荐阅读、评论、社交分享
      $articleBody.find("script, style, iframe, noscript").remove();
      $articleBody.find(".gh-sidebar, .post-full-comments, .gh-read-next, .section-read-next, .gh-comments").remove();
      $articleBody.find(".gh-article-image, .post-full-image").remove(); 
      $articleBody.find(".gh-social-share, .post-full-footer, .gh-share").remove();
      
      // 针对 KodeKloud / Ghost 常见的元数据和订阅区块进行深度清理
      $articleBody.find(".gh-article-meta, .gh-post-upgrade-cta, .section-subscription").remove();
      $articleBody.find(".gh-article-author-container, .gh-author-card, .gh-footer-subscribe").remove();
      $articleBody.find("hr + h2:contains('Join 1M+ Learners'), hr + h2:contains('Subscribe to Newsletter')").nextAll().remove();
      $articleBody.find("h2:contains('Join 1M+ Learners'), h2:contains('Subscribe to Newsletter'), h2:contains('Discussion')").remove();

      const contentHtml = $articleBody.html() || "";

      // 3. 转换为 Markdown
      const markdown = html2markdown(contentHtml, {
        frontmatter: {
          title,
          author,
          date,
          tags,
          description,
          source: request.loadedUrl,
        },
      });

      // 4. 保存到本地
      const targetFile = url2DotMdPath(request.loadedUrl!);
      const absolutePath = getStoragePath(targetFile);

      await fs.mkdir(path.dirname(absolutePath), { recursive: true });
      await fs.writeFile(absolutePath, markdown);
      log.info(`Successfully saved to ${absolutePath}`);
    } else {
      log.info(`Scanning List Page: ${request.loadedUrl}`);
    }

    // 5. 发现更多链接
    await enqueueLinks({
      regexps: [
        /^https:\/\/kodekloud\.com\/blog\/[a-zA-Z0-9-]+\/?$/, // 文章页
      ],
      globs: [
        "https://kodekloud.com/blog/page/*", // 分页页
      ],
    });
  },
});

(async () => {
  const startUrl = "https://kodekloud.com/blog/";
  const startUrls = process.argv[2] ? [process.argv[2]] : [startUrl];
  await crawler.run(startUrls);
})();
