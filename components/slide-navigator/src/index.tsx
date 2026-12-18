import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import './style.css';

export interface SlideItem {
  /** 稳定且唯一的页面 ID */
  readonly id: string;
  /** 页面标题 */
  readonly title: string;
  /** 可选副标题或摘要 */
  readonly subtitle?: string;
  /** 可选角标（如章节名） */
  readonly badge?: string;
  /** 可选自定义缩略图内容，缺省时自动渲染标题与页码微缩卡 */
  readonly thumbnail?: ReactNode;
  /** 主画面内容 */
  readonly content: ReactNode;
}

export interface SlideNavigatorProps {
  /** 演示文稿标题，同时作为区域的无障碍名称 */
  readonly title?: string;
  /** 幻灯片列表 */
  readonly slides: readonly SlideItem[];
  /** 受控当前页 ID */
  readonly value?: string;
  /** 非受控初始页 ID */
  readonly defaultValue?: string;
  /** 切换页面时触发，参数为目标页稳定 ID */
  readonly onChange?: (slideId: string) => void;
  /** 空数据时的提示标题 */
  readonly emptyTitle?: string;
  /** 空数据时的补充说明 */
  readonly emptyDescription?: string;
}

export const DEFAULT_SLIDES: readonly SlideItem[] = [
  {
    id: 'cover',
    badge: '01 · 封面',
    title: '海风设计系统 2026 提案',
    subtitle: '以清晰层级与稳定反馈打造跨端阅读体验',
    content: (
      <div className="swan-slide-navigator__card swan-slide-navigator__card--cover">
        <span className="swan-slide-navigator__kicker">季度设计评审 · 2026</span>
        <h3 className="swan-slide-navigator__slide-h1">海风设计系统提案</h3>
        <p className="swan-slide-navigator__slide-lead">
          聚焦排版节奏、可读对比度与触控可达性，让文档、产品页与演示讲稿共享同一套视觉语言。
        </p>
        <div className="swan-slide-navigator__cover-meta">
          <span>6 页讲稿</span>
          <span aria-hidden="true">·</span>
          <span>原创排版示例</span>
        </div>
      </div>
    ),
  },
  {
    id: 'insights',
    badge: '02 · 背景',
    title: '核心洞察与阅读痛点',
    subtitle: '长提案中读者最常遇到的定位与对比难题',
    content: (
      <div className="swan-slide-navigator__card">
        <h3 className="swan-slide-navigator__slide-h2">为什么需要缩略图导航？</h3>
        <div className="swan-slide-navigator__stat-grid">
          <div className="swan-slide-navigator__stat-box">
            <strong>72%</strong>
            <span>评审读者会跳过中间页直接查看结论与排期</span>
          </div>
          <div className="swan-slide-navigator__stat-box">
            <strong>3 秒</strong>
            <span>缩略图概览帮助快速确认当前所处章节与总页数</span>
          </div>
          <div className="swan-slide-navigator__stat-box">
            <strong>0 干扰</strong>
            <span>组件内局部键盘导航，不劫持宿主页面快捷键</span>
          </div>
        </div>
      </div>
    ),
  },
  {
    id: 'architecture',
    badge: '03 · 架构',
    title: '信息架构与三步阅读流',
    subtitle: '从概览、细节到决策的自然过渡',
    content: (
      <div className="swan-slide-navigator__card">
        <h3 className="swan-slide-navigator__slide-h2">三步建立清晰讲稿结构</h3>
        <ol className="swan-slide-navigator__steps">
          <li>
            <strong>定锚点</strong>
            <span>封面页明确主题、听众与核心问题，建立阅读预期。</span>
          </li>
          <li>
            <strong>展证据</strong>
            <span>每页只承载一个核心论点，配合简洁数据或结构图。</span>
          </li>
          <li>
            <strong>给行动</strong>
            <span>结尾页汇总下一步排期与负责角色，便于会后跟进。</span>
          </li>
        </ol>
      </div>
    ),
  },
  {
    id: 'typography',
    badge: '04 · 规范',
    title: '排版层级与明暗主题适配',
    subtitle: '兼顾小屏阅读与大屏投影的可辨识度',
    content: (
      <div className="swan-slide-navigator__card">
        <h3 className="swan-slide-navigator__slide-h2">字号与对比度基线</h3>
        <div className="swan-slide-navigator__type-rows">
          <div className="swan-slide-navigator__type-row">
            <span className="swan-slide-navigator__type-tag">标题 22–28px</span>
            <span>行高 1.3，长标题自动换行不裁切关键信息</span>
          </div>
          <div className="swan-slide-navigator__type-row">
            <span className="swan-slide-navigator__type-tag">正文 15px</span>
            <span>行高 1.6，正文与背景保持 ≥ 4.5:1 对比度</span>
          </div>
          <div className="swan-slide-navigator__type-row">
            <span className="swan-slide-navigator__type-tag">触控 44px</span>
            <span>翻页与缩略图按钮均满足触屏热区与焦点环规范</span>
          </div>
        </div>
      </div>
    ),
  },
  {
    id: 'milestones',
    badge: '05 · 排期',
    title: '交付里程碑与验收节点',
    subtitle: '按阶段推进组件落地与团队复用',
    content: (
      <div className="swan-slide-navigator__card">
        <h3 className="swan-slide-navigator__slide-h2">三阶段交付计划</h3>
        <div className="swan-slide-navigator__timeline">
          <div className="swan-slide-navigator__milestone">
            <span>第 1 周</span>
            <strong>基础结构与无障碍</strong>
            <p>完成受控/非受控接口、键盘导航与读屏状态播报。</p>
          </div>
          <div className="swan-slide-navigator__milestone">
            <span>第 2 周</span>
            <strong>响应式与边界验证</strong>
            <p>覆盖 320–1440px、空数据、单页及删除当前页回退。</p>
          </div>
          <div className="swan-slide-navigator__milestone">
            <span>第 3 周</span>
            <strong>工作台复用与归档</strong>
            <p>在团队提案模板中接入并沉淀双语文档。</p>
          </div>
        </div>
      </div>
    ),
  },
  {
    id: 'closing',
    badge: '06 · 结尾',
    title: '感谢阅读与下一步协作',
    subtitle: '欢迎在评论区提出排版与交互改进建议',
    content: (
      <div className="swan-slide-navigator__card swan-slide-navigator__card--closing">
        <span className="swan-slide-navigator__kicker">Q &amp; A</span>
        <h3 className="swan-slide-navigator__slide-h1">感谢观看</h3>
        <p className="swan-slide-navigator__slide-lead">
          使用左侧/下方缩略图、上一页/下一页按钮，或在缩略图条内按方向键、Home / End 快速跳转任意一页。
        </p>
      </div>
    ),
  },
];

function resolveActiveIndex(
  slides: readonly SlideItem[],
  candidateId: string | undefined,
  fallbackIndex: number
): number {
  if (slides.length === 0) return -1;
  if (candidateId !== undefined) {
    const found = slides.findIndex((s) => s.id === candidateId);
    if (found !== -1) return found;
  }
  return Math.min(Math.max(0, fallbackIndex), slides.length - 1);
}

export function SlideNavigator({
  title = '演示文稿预览',
  slides,
  value: controlledValue,
  defaultValue,
  onChange,
  emptyTitle = '暂无可预览的幻灯片',
  emptyDescription = '请传入至少一页包含稳定 id、标题和内容的幻灯片数据。',
}: SlideNavigatorProps) {
  const baseId = useId();
  const isControlled = controlledValue !== undefined;

  const [internalId, setInternalId] = useState<string | undefined>(() => {
    if (defaultValue !== undefined && slides.some((s) => s.id === defaultValue)) {
      return defaultValue;
    }
    return slides[0]?.id;
  });

  const lastValidIndexRef = useRef<number>(0);
  const railRef = useRef<HTMLElement | null>(null);
  const thumbRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const shouldFocusThumbRef = useRef<boolean>(false);
  const hasMountedRef = useRef<boolean>(false);
  const prevAnnouncedIdRef = useRef<string | undefined>(undefined);
  const [announcement, setAnnouncement] = useState<string>('');

  const candidateId = isControlled ? controlledValue : internalId;
  const activeIndex = resolveActiveIndex(slides, candidateId, lastValidIndexRef.current);
  const activeSlide = activeIndex >= 0 ? slides[activeIndex] : null;
  const activeId = activeSlide?.id;

  // 记录最近一次有效索引，便于当前页被删除时回退到相邻有效页
  useEffect(() => {
    if (activeIndex >= 0) {
      lastValidIndexRef.current = activeIndex;
    }
  }, [activeIndex]);

  // 非受控模式下，若当前页被删除则同步内部 ID 到回退页
  useEffect(() => {
    if (!isControlled && activeId !== internalId) {
      setInternalId(activeId);
    }
  }, [isControlled, activeId, internalId]);

  // 仅按实际生效页播报，受控模式下父层未采纳 onChange 时不会误报
  useEffect(() => {
    if (!hasMountedRef.current) {
      prevAnnouncedIdRef.current = activeId;
      return;
    }
    if (activeSlide && activeId !== prevAnnouncedIdRef.current) {
      prevAnnouncedIdRef.current = activeId;
      setAnnouncement(`第 ${activeIndex + 1} / ${slides.length} 页：${activeSlide.title}`);
    } else if (!activeSlide) {
      prevAnnouncedIdRef.current = undefined;
    }
  }, [activeId, activeIndex, activeSlide, slides.length]);

  const scrollThumbIntoRail = (button: HTMLButtonElement) => {
    const rail = railRef.current;
    if (!rail) return;
    const focusPadding = 6;
    const itemLeft = button.offsetLeft;
    const itemRight = itemLeft + button.offsetWidth;
    const viewLeft = rail.scrollLeft;
    const viewRight = viewLeft + rail.clientWidth;
    if (itemLeft - focusPadding < viewLeft) {
      rail.scrollLeft = Math.max(0, itemLeft - focusPadding);
    } else if (itemRight + focusPadding > viewRight) {
      rail.scrollLeft = itemRight + focusPadding - rail.clientWidth;
    }
  };

  // 仅在挂载后翻页时横向滚动缩略图轨道，不改变外层页面滚动
  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    if (!activeId) return;
    const button = thumbRefs.current.get(activeId);
    if (!button) return;

    scrollThumbIntoRail(button);
    if (shouldFocusThumbRef.current) {
      shouldFocusThumbRef.current = false;
      button.focus({ preventScroll: true });
    }
  }, [activeId]);

  const selectIndex = (nextIndex: number, moveFocusToThumb = false) => {
    if (slides.length === 0) return;
    const clamped = Math.min(Math.max(0, nextIndex), slides.length - 1);
    const target = slides[clamped];
    if (!target) return;

    lastValidIndexRef.current = clamped;

    if (target.id === activeId) {
      if (moveFocusToThumb) {
        const button = thumbRefs.current.get(target.id);
        if (button) {
          scrollThumbIntoRail(button);
          button.focus({ preventScroll: true });
        }
      }
      return;
    }

    shouldFocusThumbRef.current = moveFocusToThumb;
    if (!isControlled) {
      setInternalId(target.id);
    }
    onChange?.(target.id);
  };

  const handleKeyDown = (
    event: KeyboardEvent<HTMLElement>,
    fromThumb: boolean,
    focusedIndex?: number
  ) => {
    if (slides.length <= 1 || event.target !== event.currentTarget || event.defaultPrevented) return;
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    const baseIndex = fromThumb && focusedIndex !== undefined ? focusedIndex : activeIndex;
    const { key } = event;
    if (key === 'ArrowRight' || key === 'ArrowDown') {
      event.preventDefault();
      selectIndex(baseIndex + 1, fromThumb);
    } else if (key === 'ArrowLeft' || key === 'ArrowUp') {
      event.preventDefault();
      selectIndex(baseIndex - 1, fromThumb);
    } else if (key === 'Home') {
      event.preventDefault();
      selectIndex(0, fromThumb);
    } else if (key === 'End') {
      event.preventDefault();
      selectIndex(slides.length - 1, fromThumb);
    }
  };

  const titleId = `${baseId}-title`;
  const stageId = `${baseId}-stage`;
  const total = slides.length;
  const isFirst = activeIndex <= 0;
  const isLast = activeIndex === -1 || activeIndex >= total - 1;

  return (
    <section className="swan-slide-navigator" aria-labelledby={titleId}>
      <header className="swan-slide-navigator__header">
        <div className="swan-slide-navigator__heading-group">
          <h2 id={titleId} className="swan-slide-navigator__title">
            {title}
          </h2>
          {activeSlide && (
            <p className="swan-slide-navigator__current-title">{activeSlide.title}</p>
          )}
        </div>

        <div className="swan-slide-navigator__controls" role="group" aria-label="翻页控制">
          <output className="swan-slide-navigator__counter" aria-label="当前页码">
            {total > 0 ? `${activeIndex + 1} / ${total}` : '0 / 0'}
          </output>
          <div className="swan-slide-navigator__nav-buttons">
            <button
              type="button"
              className="swan-slide-navigator__nav-btn"
              onClick={() => selectIndex(activeIndex - 1, false)}
              disabled={isFirst}
              aria-label="上一页"
            >
              <span aria-hidden="true">←</span>
              <span>上一页</span>
            </button>
            <button
              type="button"
              className="swan-slide-navigator__nav-btn swan-slide-navigator__nav-btn--primary"
              onClick={() => selectIndex(activeIndex + 1, false)}
              disabled={isLast}
              aria-label="下一页"
            >
              <span>下一页</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
      </header>

      <div className="swan-slide-navigator__body">
        <div
          id={stageId}
          className="swan-slide-navigator__stage"
          role="region"
          aria-label={
            activeSlide
              ? `第 ${activeIndex + 1} 页，共 ${total} 页：${activeSlide.title}`
              : emptyTitle
          }
          tabIndex={total > 0 ? 0 : -1}
          onKeyDown={(e) => handleKeyDown(e, false)}
        >
          {activeSlide ? (
            <article className="swan-slide-navigator__canvas">
              {activeSlide.content}
            </article>
          ) : (
            <div className="swan-slide-navigator__empty" role="status">
              <p className="swan-slide-navigator__empty-title">{emptyTitle}</p>
              <p className="swan-slide-navigator__empty-desc">{emptyDescription}</p>
            </div>
          )}
        </div>

        {total > 0 && (
          <nav
            ref={railRef}
            className="swan-slide-navigator__rail"
            aria-label="幻灯片缩略图列表"
          >
            <ol className="swan-slide-navigator__thumbs">
              {slides.map((slide, index) => {
                const isCurrent = slide.id === activeId;
                return (
                  <li key={slide.id} className="swan-slide-navigator__thumb-item">
                    <button
                      ref={(node) => {
                        if (node) {
                          thumbRefs.current.set(slide.id, node);
                        } else {
                          thumbRefs.current.delete(slide.id);
                        }
                      }}
                      type="button"
                      tabIndex={isCurrent ? 0 : -1}
                      className={`swan-slide-navigator__thumb-btn ${
                        isCurrent ? 'is-current' : ''
                      }`}
                      aria-current={isCurrent ? 'step' : undefined}
                      aria-controls={stageId}
                      onClick={() => selectIndex(index, false)}
                      onKeyDown={(e) => handleKeyDown(e, true, index)}
                    >
                      <span className="swan-slide-navigator__thumb-num">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span className="swan-slide-navigator__thumb-preview">
                        {slide.thumbnail ?? (
                          <>
                            {slide.badge && (
                              <span className="swan-slide-navigator__thumb-badge">
                                {slide.badge}
                              </span>
                            )}
                            <span className="swan-slide-navigator__thumb-title">
                              {slide.title}
                            </span>
                            {slide.subtitle && (
                              <span className="swan-slide-navigator__thumb-sub">
                                {slide.subtitle}
                              </span>
                            )}
                          </>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
        )}
      </div>

      <div className="swan-slide-navigator__sr-only" aria-live="polite" role="status">
        {announcement}
      </div>
    </section>
  );
}

export default function Demo() {
  const [currentId, setCurrentId] = useState<string>(DEFAULT_SLIDES[0].id);

  return (
    <div className="swan-slide-navigator-demo">
      <SlideNavigator
        title="海风设计系统 · 讲稿预览"
        slides={DEFAULT_SLIDES}
        value={currentId}
        onChange={setCurrentId}
      />
    </div>
  );
}
