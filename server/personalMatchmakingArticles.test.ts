import { readFileSync } from "node:fs";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { blogPosts, type BlogPost } from "../drizzle/schema";
import { publicProcedure, router, teamProcedure } from "./_core/trpc";
import { isSafeBlogCoverImage, sanitizeBlogContent } from "./blogContent";
import { PERSONAL_MATCHMAKING_ARTICLES, mergePersonalMatchmakingArticles, personalMatchmakingArticle } from "../shared/personalMatchmakingArticles";
vi.mock("./db", () => ({ getDb: vi.fn() }));
import { getDb } from "./db";
import { buildSitemap, prepareSeoPage, publicBlogReader, SEO_ORIGIN } from "./seoRoutes";

// Compile the real public router block without importing unrelated providers.
const source = ts.createSourceFile("routers.ts", readFileSync(new URL("./routers.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
let block = "";
function visit(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && node.name.getText(source) === "blog") block = node.initializer.getText(source);
  ts.forEachChild(node, visit);
}
visit(source);
const compiled = ts.transpileModule(`const blogRouter = ${block};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const blogRouter = new Function("router", "publicProcedure", "teamProcedure", "z", "getDb", "blogPosts", "eq", "and", "desc", "TRPCError", "sanitizeBlogContent", "isSafeBlogCoverImage", "mergePersonalMatchmakingArticles", "personalMatchmakingArticle", `${compiled}\nreturn blogRouter;`)(router, publicProcedure, teamProcedure, z, getDb, blogPosts, eq, and, desc, TRPCError, sanitizeBlogContent, isSafeBlogCoverImage, mergePersonalMatchmakingArticles, personalMatchmakingArticle);
const context = { user: null, teamMember: null, req: { headers: {} }, res: {} } as any;
const dialect = new MySqlDialect();
function mockDb(rows: BlogPost[] = []) {
  const db = {
    select: vi.fn((projection?: Record<string, unknown>) => {
      let predicate: any;
      let limit = Infinity;
      const chain: any = {
        from: () => chain,
        where: (value: any) => { predicate = value; return chain; },
        orderBy: () => chain,
        limit: (value: number) => { limit = value; return chain; },
        then: (resolve: any, reject: any) => {
          const sql = dialect.sqlToQuery(predicate);
          const keys = Array.from(sql.sql.matchAll(/`blog_posts`\.`(slug|isPublished)` = \?/g), match => match[1]);
          const result = rows.filter(row => keys.every((key, index) => row[key as keyof BlogPost] === sql.params[index])).slice(0, limit);
          return Promise.resolve(result.map(row => projection ? Object.fromEntries(Object.keys(projection).map(key => [key, row[key as keyof BlogPost]])) : { ...row })).then(resolve, reject);
        },
      };
      return chain;
    }),
    insert: vi.fn(() => { throw new Error("Unexpected write"); }),
    update: vi.fn(() => { throw new Error("Unexpected write"); }),
    delete: vi.fn(() => { throw new Error("Unexpected write"); }),
  };
  vi.mocked(getDb).mockResolvedValue(db as any);
  return db;
}
const template = '<html lang="he"><head><title>old</title></head><body><div id="root"></div></body></html>';

describe("versioned personal matchmaking editorial", () => {
  beforeEach(() => vi.resetAllMocks());
  it("has three distinct useful Hebrew articles with matching DTO dates and no invented imagery", () => {
    expect(PERSONAL_MATCHMAKING_ARTICLES).toHaveLength(3);
    expect(new Set(PERSONAL_MATCHMAKING_ARTICLES.map(post => post.title)).size).toBe(3);
    for (const post of PERSONAL_MATCHMAKING_ARTICLES) {
      const text = post.content.replace(/<[^>]*>/g, " ");
      expect(text.trim().split(/\s+/).length).toBeGreaterThanOrEqual(600);
      expect(text.trim().split(/\s+/).length).toBeLessThanOrEqual(850);
      expect(text).not.toMatch(/[—–]/);
      expect(post.metaDescription!.length).toBeLessThanOrEqual(160);
      expect(post.coverImage).toBeNull();
      expect(new Date(post.publishedAt).toISOString()).toMatch(/^2026-12-02/);
      expect(post.content).toContain('/personal-matchmaking');
      expect(post.content).toContain('/coaching');
      expect(post.content).toContain('/single-session');
      expect(post.content).toContain('2,550');
      expect(post.content).toContain('<h2>');
      expect(post.content).toContain('שאלות נפוצות');
      expect(sanitizeBlogContent(post.content)).not.toMatch(/<script|onerror=/);
    }
  });

  it("merges with an existing CMS post consistently in public API, SEO list and sitemap without writes", async () => {
    const existing = { ...PERSONAL_MATCHMAKING_ARTICLES[0], id: 80, slug: "existing-cms", title: "מאמר קיים", publishedAt: 1 };
    const db = mockDb([existing]);
    const caller = blogRouter.createCaller(context);
    const api = await caller.list({ limit: 50 });
    const seo = await publicBlogReader.list();
    expect(api.map((post: BlogPost) => post.slug)).toEqual(seo.map(post => post.slug));
    expect(api).toHaveLength(4);
    expect(api[0]).not.toHaveProperty("content");
    const index = await prepareSeoPage(template, "/blog");
    const sitemap = buildSitemap(await publicBlogReader.sitemap());
    expect(index.html).toContain('existing-cms');
    for (const post of PERSONAL_MATCHMAKING_ARTICLES) {
      expect(index.html).toContain(`/blog/${post.slug}`);
      expect(sitemap).toContain(`${SEO_ORIGIN}/blog/${post.slug}`);
      const apiPost = await caller.getBySlug({ slug: post.slug });
      const seoPost = await publicBlogReader.article(post.slug);
      expect(apiPost.content).toEqual(sanitizeBlogContent(seoPost!.content));
      const page = await prepareSeoPage(template, `/blog/${post.slug}`);
      expect(page.status).toBe(200);
      expect(page.noindex).toBe(false);
      expect(page.html).toContain(`rel="canonical" href="${SEO_ORIGIN}/blog/${post.slug}"`);
      expect(page.html).toContain(sanitizeBlogContent(post.content));
      expect(page.html).toContain('id="blog-structured-data"');
      expect(page.html).toContain('"@type":"BlogPosting"');
      expect(page.html).toContain('"name":"הילית כספי"');
      expect(page.html).toContain('utm_content=' + post.slug);
    }
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    expect(db.delete).not.toHaveBeenCalled();
  });

  it("CMS wins collisions in index, API, full HTML and sitemap, including old timestamps", async () => {
    const staticPost = PERSONAL_MATCHMAKING_ARTICLES[0];
    const cms = { ...staticPost, id: 90, title: "כותרת מקורית מהמאגר", content: "<p>התוכן המקורי נשאר</p>", publishedAt: 1, updatedAt: 2 };
    mockDb([cms]);
    const caller = blogRouter.createCaller(context);
    const api = await caller.list({ limit: 50 });
    expect(api.filter((post: BlogPost) => post.slug === cms.slug)).toEqual([expect.objectContaining({ id: 90, title: cms.title })]);
    expect((await caller.getBySlug({ slug: cms.slug })).content).toBe(cms.content);
    expect((await publicBlogReader.list()).find(post => post.slug === cms.slug)?.title).toBe(cms.title);
    const page = await prepareSeoPage(template, `/blog/${cms.slug}`);
    expect(page.html).toContain(cms.content);
    expect(page.html).not.toContain(staticPost.content);
    const sitemapRows = await publicBlogReader.sitemap();
    expect(sitemapRows.filter(post => post.slug === cms.slug)).toEqual([{ slug: cms.slug, publishedAt: 1, updatedAt: 2 }]);
    expect(buildSitemap(sitemapRows).split(`/blog/${cms.slug}`).length - 1).toBe(1);
  });

  it("never leaks drafts or returns false missing results during database outage", async () => {
    const draft = { ...PERSONAL_MATCHMAKING_ARTICLES[0], id: 100, slug: "private-draft", isPublished: false };
    mockDb([draft]);
    const caller = blogRouter.createCaller(context);
    expect((await caller.list()).some((post: BlogPost) => post.slug === draft.slug)).toBe(false);
    await expect(caller.getBySlug({ slug: draft.slug })).rejects.toMatchObject({ code: "NOT_FOUND" });
    vi.mocked(getDb).mockResolvedValue(null);
    await expect(publicBlogReader.list()).rejects.toThrow("unavailable");
    await expect(publicBlogReader.article(PERSONAL_MATCHMAKING_ARTICLES[0].slug)).rejects.toThrow("unavailable");
    await expect(publicBlogReader.sitemap()).rejects.toThrow("unavailable");
    await expect(caller.list()).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  });
});
