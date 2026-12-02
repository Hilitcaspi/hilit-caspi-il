import React from "react";
import {
  BLOG_MATCHMAKING_CLASSES as styles,
  BLOG_MATCHMAKING_COPY as copy,
  isPersonalMatchmakingArticle,
  personalMatchmakingBlogHref,
  type MatchmakingArticleContext,
} from "@shared/blogPersonalMatchmaking";

export default function BlogPersonalMatchmaking({
  article,
}: {
  article: MatchmakingArticleContext;
}) {
  if (!isPersonalMatchmakingArticle(article)) return null;
  return (
    <aside
      aria-label={copy.ariaLabel}
      className={styles.section}
      dir="rtl"
      lang="he"
    >
      <p className={styles.eyebrow}>{copy.eyebrow}</p>
      <h2 className={styles.title}>{copy.title}</h2>
      <p className={styles.text}>{copy.text}</p>
      <p className={styles.process}>{copy.process}</p>
      <p className={styles.disclaimer}>{copy.disclaimer}</p>
      <a
        href={personalMatchmakingBlogHref(article.slug)}
        className={styles.link}
      >
        {copy.linkLabel}
      </a>
    </aside>
  );
}
