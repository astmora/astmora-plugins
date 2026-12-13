import React, { useMemo, useState } from "react";
import type { DesignTokens, ScreenNodeData } from "@/types";
import {
  LiveHtmlSandbox,
  type SandboxRedlineMeasure,
} from "./LiveHtmlSandbox";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Home,
  MapPin,
  Minus,
  Package,
  Plus,
  Search,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Store,
  User,
} from "lucide-react";

export interface DemoProduct {
  spuId: string;
  title: string;
  tag: string;
  shop: string;
  monthlySales: number;
  basePriceCents: number;
  gradient: string;
  emoji: string;
  skus: Array<{
    skuId: string;
    color: string;
    size: string;
    priceCents: number;
    stock: number;
  }>;
}

export interface DemoCartItem {
  skuId: string;
  spuId: string;
  title: string;
  specText: string;
  shop: string;
  priceCents: number;
  qty: number;
  selected: boolean;
  emoji: string;
}

export interface DemoOrder {
  orderId: string;
  status: "PENDING_PAY" | "PAID" | "SHIPPED";
  totalCents: number;
  itemSummary: string;
  qty: number;
  createdAt: string;
}

export interface PrototypeRuntimeState {
  searchQuery: string;
  selectedSpuId: string;
  cart: DemoCartItem[];
  orders: DemoOrder[];
  stockOverrides: Record<string, number>;
}

export const DEMO_PRODUCTS: DemoProduct[] = [
  {
    spuId: "spu_101",
    title: "轻弹全掌碳板竞速跑步鞋 男女同款透气缓震运动鞋",
    tag: "百亿补贴",
    shop: "极速运动官方旗舰店",
    monthlySales: 2840,
    basePriceCents: 45900,
    gradient: "linear-gradient(135deg, #2b2f3a 0%, #52596b 100%)",
    emoji: "👟",
    skus: [
      { skuId: "sku_101_b41", color: "曜石黑", size: "41", priceCents: 45900, stock: 8 },
      { skuId: "sku_101_b42", color: "曜石黑", size: "42", priceCents: 45900, stock: 3 },
      { skuId: "sku_101_b43", color: "曜石黑", size: "43", priceCents: 47900, stock: 1 },
      { skuId: "sku_101_w41", color: "云雾白", size: "41", priceCents: 46900, stock: 5 },
      { skuId: "sku_101_w42", color: "云雾白", size: "42", priceCents: 46900, stock: 2 },
      { skuId: "sku_101_w43", color: "云雾白", size: "43", priceCents: 48900, stock: 0 },
    ],
  },
  {
    spuId: "spu_102",
    title: "降噪无线蓝牙头戴耳机 空间音频 60小时长续航",
    tag: "天猫精选",
    shop: "声学实验室旗舰店",
    monthlySales: 1620,
    basePriceCents: 69900,
    gradient: "linear-gradient(135deg, #1d3557 0%, #457b9d 100%)",
    emoji: "🎧",
    skus: [
      { skuId: "sku_102_s1", color: "星际银", size: "标准版", priceCents: 69900, stock: 12 },
      { skuId: "sku_102_s2", color: "深空灰", size: "标准版", priceCents: 69900, stock: 6 },
      { skuId: "sku_102_p1", color: "星际银", size: "Pro礼盒", priceCents: 79900, stock: 0 },
    ],
  },
  {
    spuId: "spu_103",
    title: "极简机械键盘 75%配列三模热插拔 静音轴体",
    tag: "新品热销",
    shop: "键客外设专营店",
    monthlySales: 930,
    basePriceCents: 32900,
    gradient: "linear-gradient(135deg, #1b4332 0%, #40916c 100%)",
    emoji: "⌨️",
    skus: [
      { skuId: "sku_103_g1", color: "松柏绿", size: "静音茶轴", priceCents: 32900, stock: 9 },
      { skuId: "sku_103_g2", color: "奶酪白", size: "线性红轴", priceCents: 34900, stock: 4 },
    ],
  },
  {
    spuId: "spu_104",
    title: "意式便携迷你咖啡机 20Bar高压萃取 露营办公通用",
    tag: "官方立减",
    shop: "晨光生活馆",
    monthlySales: 1180,
    basePriceCents: 28800,
    gradient: "linear-gradient(135deg, #6f4e37 0%, #a67c52 100%)",
    emoji: "☕",
    skus: [
      { skuId: "sku_104_c1", color: "摩卡棕", size: "标配版", priceCents: 28800, stock: 7 },
      { skuId: "sku_104_c2", color: "奶油白", size: "双杯套装", priceCents: 33800, stock: 2 },
    ],
  },
];

export function createInitialPrototypeRuntime(): PrototypeRuntimeState {
  return {
    searchQuery: "",
    selectedSpuId: "spu_101",
    cart: [
      {
        skuId: "sku_101_b42",
        spuId: "spu_101",
        title: "轻弹全掌碳板竞速跑步鞋 男女同款透气缓震运动鞋",
        specText: "曜石黑 / 42码",
        shop: "极速运动官方旗舰店",
        priceCents: 45900,
        qty: 1,
        selected: true,
        emoji: "👟",
      },
    ],
    orders: [
      {
        orderId: "TB202612100088",
        status: "SHIPPED",
        totalCents: 32900,
        itemSummary: "极简机械键盘（松柏绿 / 静音茶轴）",
        qty: 1,
        createdAt: "12-10 11:20",
      },
    ],
    stockOverrides: {},
  };
}

function formatYuan(cents: number): string {
  return (cents / 100).toFixed(2);
}

interface LiveScreenRendererProps {
  screen: ScreenNodeData;
  tokens: DesignTokens;
  interactive?: boolean;
  redlineEnabled?: boolean;
  onSandboxRedlineHover?: (measure: SandboxRedlineMeasure | null) => void;
  onSandboxRedlineLock?: (measure: SandboxRedlineMeasure) => void;
  runtime: PrototypeRuntimeState;
  onUpdateRuntime?: (updater: (prev: PrototypeRuntimeState) => PrototypeRuntimeState) => void;
  onNavigate?: (targetScreenId: string) => void;
}

export const LiveScreenRenderer = React.memo(function LiveScreenRenderer({
  screen,
  tokens,
  interactive = false,
  redlineEnabled = false,
  onSandboxRedlineHover,
  onSandboxRedlineLock,
  runtime,
  onUpdateRuntime,
  onNavigate,
}: LiveScreenRendererProps) {
  const [toast, setToast] = useState<string | null>(null);
  const [skuDrawerOpen, setSkuDrawerOpen] = useState(screen.template === "taobao-detail");
  const [paySheetOpen, setPaySheetOpen] = useState(false);

  const product = useMemo(
    () => DEMO_PRODUCTS.find((p) => p.spuId === runtime.selectedSpuId) ?? DEMO_PRODUCTS[0],
    [runtime.selectedSpuId]
  );

  const colors = useMemo(
    () => Array.from(new Set(product.skus.map((s) => s.color))),
    [product]
  );
  const sizes = useMemo(
    () => Array.from(new Set(product.skus.map((s) => s.size))),
    [product]
  );

  const [chosenColor, setChosenColor] = useState<string>(colors[0] ?? "");
  const [chosenSize, setChosenSize] = useState<string>(sizes[1] ?? sizes[0] ?? "");

  const effectiveColor = colors.includes(chosenColor) ? chosenColor : colors[0] ?? "";
  const effectiveSize = sizes.includes(chosenSize) ? chosenSize : sizes[0] ?? "";

  const activeSku = useMemo(() => {
    const raw = product.skus.find((s) => s.color === effectiveColor && s.size === effectiveSize) ?? product.skus[0];
    const override = runtime.stockOverrides[raw.skuId];
    return {
      ...raw,
      stock: override !== undefined ? override : raw.stock,
    };
  }, [product, effectiveColor, effectiveSize, runtime.stockOverrides]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2200);
  };

  const baseStyle: React.CSSProperties = {
    backgroundColor: tokens.surfaceBg,
    color: tokens.textPrimary,
    fontSize: `${Math.round(13 * tokens.fontScale)}px`,
  };

  const cardStyle: React.CSSProperties = {
    backgroundColor: tokens.cardBg,
    borderRadius: `${tokens.radiusPx}px`,
  };

  const btnPrimaryStyle: React.CSSProperties = {
    background: `linear-gradient(90deg, ${tokens.brandSecondary}, ${tokens.brandColor})`,
    borderRadius: `${Math.min(tokens.radiusPx + 8, 999)}px`,
    color: "#ffffff",
  };

  const safeBottomClass = tokens.safeAreaBottom ? "pb-4" : "pb-1.5";

  const renderBottomNav = (activeTab: "home" | "cart" | "orders") => (
    <div
      data-inspect="bottom-tab-bar"
      className={`border-t border-black/8 bg-white px-4 pt-2 ${safeBottomClass} flex items-center justify-around text-[10px] shrink-0`}
    >
      <button
        type="button"
        disabled={!interactive}
        onClick={() => onNavigate?.("scr-home")}
        className="flex flex-col items-center gap-0.5"
        style={{ color: activeTab === "home" ? tokens.brandColor : tokens.textMuted }}
      >
        <Home className="w-4 h-4" />
        <span>首页</span>
      </button>
      <button
        type="button"
        disabled={!interactive}
        onClick={() => onNavigate?.("scr-search")}
        className="flex flex-col items-center gap-0.5"
        style={{ color: tokens.textMuted }}
      >
        <Search className="w-4 h-4" />
        <span>搜索</span>
      </button>
      <button
        type="button"
        disabled={!interactive}
        onClick={() => onNavigate?.("scr-cart")}
        className="relative flex flex-col items-center gap-0.5"
        style={{ color: activeTab === "cart" ? tokens.brandColor : tokens.textMuted }}
      >
        <ShoppingCart className="w-4 h-4" />
        <span>购物车</span>
        {runtime.cart.length > 0 && (
          <span
            className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full text-[9px] text-white flex items-center justify-center font-bold"
            style={{ backgroundColor: tokens.brandColor }}
          >
            {runtime.cart.reduce((sum, i) => sum + i.qty, 0)}
          </span>
        )}
      </button>
      <button
        type="button"
        disabled={!interactive}
        onClick={() => onNavigate?.("scr-orders")}
        className="flex flex-col items-center gap-0.5"
        style={{ color: activeTab === "orders" ? tokens.brandColor : tokens.textMuted }}
      >
        <User className="w-4 h-4" />
        <span>我的订单</span>
      </button>
    </div>
  );

  // 0. Uploaded static design mockup / screenshot
  if (screen.template === "uploaded-image" && screen.imageDataUrl) {
    return (
      <div
        style={baseStyle}
        className="w-full h-full flex flex-col overflow-auto bg-[#f4f5f7] items-center"
      >
        <img
          src={screen.imageDataUrl}
          alt={screen.title}
          data-inspect="uploaded-design-image"
          className="w-full h-auto block select-none"
        />
      </div>
    );
  }

  // 0.5 True AI-generated sandboxed live HTML prototype
  if (screen.template === "live-html" && screen.htmlCode) {
    return (
      <LiveHtmlSandbox
        screenId={screen.id}
        htmlCode={screen.htmlCode}
        tokens={tokens}
        interactive={interactive}
        redlineEnabled={redlineEnabled}
        onRedlineHover={onSandboxRedlineHover}
        onRedlineLock={onSandboxRedlineLock}
      />
    );
  }

  // 1. Taobao Home
  if (screen.template === "taobao-home") {
    return (
      <div style={baseStyle} className="w-full h-full flex flex-col overflow-hidden relative select-none">
        <div
          data-inspect="home-search-header"
          className="px-3 pt-3 pb-2.5 shrink-0"
          style={{
            background: `linear-gradient(180deg, ${tokens.brandColor} 0%, ${tokens.brandSecondary} 100%)`,
          }}
        >
          <div className="flex items-center justify-between text-white mb-2">
            <span className="font-bold text-[15px] tracking-tight">手机淘宝 · MVP</span>
            <span className="text-[10px] bg-white/20 px-2 py-0.5 rounded-full">百亿补贴</span>
          </div>
          <button
            type="button"
            disabled={!interactive}
            onClick={() => onNavigate?.("scr-search")}
            data-inspect="home-search-input"
            className="w-full bg-white rounded-full px-3 py-1.5 flex items-center justify-between text-left shadow-xs"
          >
            <span className="flex items-center gap-1.5 text-[12px]" style={{ color: tokens.textMuted }}>
              <Search className="w-3.5 h-3.5" />
              碳板跑鞋 / 降噪耳机
            </span>
            <span
              className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full text-white"
              style={{ backgroundColor: tokens.brandColor }}
            >
              搜索
            </span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
          <div
            data-inspect="home-category-grid"
            style={cardStyle}
            className="p-2.5 grid grid-cols-4 gap-2 text-center shadow-2xs"
          >
            {[
              { icon: "⚡", label: "百亿补贴" },
              { icon: "👟", label: "运动户外" },
              { icon: "🎧", label: "数码影音" },
              { icon: "☕", label: "品质生活" },
            ].map((cat) => (
              <button
                key={cat.label}
                type="button"
                disabled={!interactive}
                onClick={() => onNavigate?.("scr-search")}
                className="flex flex-col items-center gap-1"
              >
                <span className="w-8 h-8 rounded-full bg-black/5 flex items-center justify-center text-sm">
                  {cat.icon}
                </span>
                <span className="text-[10px]" style={{ color: tokens.textMuted }}>
                  {cat.label}
                </span>
              </button>
            ))}
          </div>

          <div data-inspect="home-waterfall-grid" className="grid grid-cols-2 gap-2">
            {DEMO_PRODUCTS.map((item) => (
              <button
                key={item.spuId}
                type="button"
                disabled={!interactive}
                onClick={() => {
                  onUpdateRuntime?.((prev) => ({ ...prev, selectedSpuId: item.spuId }));
                  onNavigate?.("scr-detail");
                }}
                data-inspect={`product-card-${item.spuId}`}
                style={cardStyle}
                className="text-left overflow-hidden shadow-2xs flex flex-col border border-black/5"
              >
                <div
                  className="h-24 w-full flex items-center justify-center text-3xl relative"
                  style={{ background: item.gradient }}
                >
                  <span>{item.emoji}</span>
                  <span
                    className="absolute top-1.5 left-1.5 text-[9px] text-white px-1.5 py-0.5 rounded"
                    style={{ backgroundColor: tokens.brandColor }}
                  >
                    {item.tag}
                  </span>
                </div>
                <div className="p-2 flex-1 flex flex-col justify-between gap-1.5">
                  <div className="text-[11px] font-medium leading-snug line-clamp-2">
                    {item.title}
                  </div>
                  <div className="flex items-baseline justify-between">
                    <span className="font-bold text-[14px]" style={{ color: tokens.brandColor }}>
                      <span className="text-[10px]">¥</span>
                      {Math.floor(item.basePriceCents / 100)}
                    </span>
                    <span className="text-[9px]" style={{ color: tokens.textMuted }}>
                      月销 {item.monthlySales}+
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {renderBottomNav("home")}
      </div>
    );
  }

  // 2. Search Page
  if (screen.template === "taobao-search") {
    const filtered = DEMO_PRODUCTS.filter(
      (p) =>
        !runtime.searchQuery.trim() ||
        p.title.includes(runtime.searchQuery.trim()) ||
        p.shop.includes(runtime.searchQuery.trim())
    );
    return (
      <div style={baseStyle} className="w-full h-full flex flex-col overflow-hidden relative">
        <div data-inspect="search-top-bar" className="bg-white px-2.5 py-2.5 flex items-center gap-2 border-b border-black/8 shrink-0">
          <button
            type="button"
            disabled={!interactive}
            onClick={() => onNavigate?.("scr-home")}
            className="p-1"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex-1 flex items-center gap-1.5 bg-black/5 rounded-full px-3 py-1.5">
            <Search className="w-3.5 h-3.5 text-neutral-400" />
            <input
              type="text"
              disabled={!interactive}
              value={runtime.searchQuery}
              onChange={(e) =>
                onUpdateRuntime?.((prev) => ({ ...prev, searchQuery: e.target.value }))
              }
              placeholder="搜：跑鞋 / 耳机 / 键盘"
              className="bg-transparent outline-none text-[12px] w-full"
            />
          </div>
        </div>

        <div data-inspect="search-sort-bar" className="bg-white px-4 py-2 flex items-center justify-between text-[11px] border-b border-black/5 shrink-0">
          <span className="font-semibold" style={{ color: tokens.brandColor }}>
            综合排序
          </span>
          <span style={{ color: tokens.textMuted }}>销量优先</span>
          <span style={{ color: tokens.textMuted }}>价格</span>
          <span style={{ color: tokens.textMuted }}>筛选</span>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          {filtered.length === 0 ? (
            <div style={cardStyle} className="p-6 text-center text-xs" data-inspect="search-empty-state">
              <div className="text-2xl mb-2">🔍</div>
              <div className="font-medium mb-1">未找到相关商品</div>
              <div style={{ color: tokens.textMuted }}>换个关键词试试（如“跑鞋”）</div>
            </div>
          ) : (
            filtered.map((item) => (
              <button
                key={item.spuId}
                type="button"
                disabled={!interactive}
                onClick={() => {
                  onUpdateRuntime?.((prev) => ({ ...prev, selectedSpuId: item.spuId }));
                  onNavigate?.("scr-detail");
                }}
                data-inspect={`search-item-${item.spuId}`}
                style={cardStyle}
                className="w-full p-2 flex gap-2.5 text-left border border-black/5"
              >
                <div
                  className="w-20 h-20 rounded-lg shrink-0 flex items-center justify-center text-2xl"
                  style={{ background: item.gradient }}
                >
                  {item.emoji}
                </div>
                <div className="flex-1 flex flex-col justify-between">
                  <div className="text-[12px] font-medium line-clamp-2 leading-snug">{item.title}</div>
                  <div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-bold text-[15px]" style={{ color: tokens.brandColor }}>
                        ¥{formatYuan(item.basePriceCents)}
                      </span>
                      <span className="text-[10px]" style={{ color: tokens.textMuted }}>
                        {item.monthlySales}+人付款
                      </span>
                    </div>
                    <div className="text-[10px] flex items-center gap-1 mt-0.5" style={{ color: tokens.textMuted }}>
                      <Store className="w-3 h-3" />
                      {item.shop}
                    </div>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    );
  }

  // 3. Detail + Multi-dimensional SKU Drawer
  if (screen.template === "taobao-detail") {
    const handleAddToCart = (buyNow: boolean) => {
      if (!interactive) return;
      if (activeSku.stock <= 0) {
        showToast("手慢了，该规格已抢光");
        return;
      }
      onUpdateRuntime?.((prev) => {
        const idx = prev.cart.findIndex((c) => c.skuId === activeSku.skuId);
        const nextCart = [...prev.cart];
        if (idx >= 0) {
          nextCart[idx] = {
            ...nextCart[idx],
            qty: Math.min(nextCart[idx].qty + 1, activeSku.stock),
            selected: true,
          };
        } else {
          nextCart.unshift({
            skuId: activeSku.skuId,
            spuId: product.spuId,
            title: product.title,
            specText: `${activeSku.color} / ${activeSku.size}`,
            shop: product.shop,
            priceCents: activeSku.priceCents,
            qty: 1,
            selected: true,
            emoji: product.emoji,
          });
        }
        return { ...prev, cart: nextCart };
      });
      if (buyNow) {
        onNavigate?.("scr-checkout");
      } else {
        showToast(`已加入购物车：${activeSku.color} / ${activeSku.size}`);
        setTimeout(() => onNavigate?.("scr-cart"), 450);
      }
    };

    return (
      <div style={baseStyle} className="w-full h-full flex flex-col overflow-hidden relative">
        <div className="flex-1 overflow-y-auto">
          <div
            data-inspect="detail-hero-image"
            className="h-44 w-full relative flex items-center justify-center text-6xl"
            style={{ background: product.gradient }}
          >
            <button
              type="button"
              disabled={!interactive}
              onClick={() => onNavigate?.("scr-home")}
              className="absolute top-3 left-3 w-7 h-7 rounded-full bg-black/35 text-white flex items-center justify-center"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span>{product.emoji}</span>
            <span className="absolute bottom-2 right-3 text-[10px] bg-black/40 text-white px-2 py-0.5 rounded-full">
              1 / 5
            </span>
          </div>

          <div className="p-2.5 space-y-2">
            <div data-inspect="detail-price-card" style={cardStyle} className="p-3 shadow-2xs">
              <div className="flex items-baseline justify-between mb-1">
                <div className="font-bold text-[20px]" style={{ color: tokens.brandColor }}>
                  <span className="text-xs">¥</span>
                  {formatYuan(activeSku.priceCents)}
                </div>
                <span className="text-[10px]" style={{ color: tokens.textMuted }}>
                  剩余库存 {activeSku.stock} 件
                </span>
              </div>
              <div className="font-semibold text-[13px] leading-snug mb-1.5">{product.title}</div>
              <div className="flex items-center gap-2 text-[10px]" style={{ color: tokens.textMuted }}>
                <span className="flex items-center gap-0.5 text-emerald-700">
                  <ShieldCheck className="w-3 h-3" /> 7天无理由退货
                </span>
                <span>· 极速退款 · 运费险</span>
              </div>
            </div>

            <button
              type="button"
              disabled={!interactive}
              onClick={() => setSkuDrawerOpen((v) => !v)}
              data-inspect="detail-sku-trigger"
              style={cardStyle}
              className="w-full px-3 py-2.5 flex items-center justify-between text-left shadow-2xs"
            >
              <div>
                <span className="text-[11px] mr-2" style={{ color: tokens.textMuted }}>
                  已选
                </span>
                <span className="text-[12px] font-medium">
                  {activeSku.color} / {activeSku.size}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-neutral-400" />
            </button>

            {skuDrawerOpen && (
              <div
                data-inspect="detail-sku-sheet"
                style={cardStyle}
                className="p-3 border border-black/10 shadow-sm space-y-2.5"
              >
                <div className="flex items-center gap-2.5 pb-2 border-b border-black/8">
                  <div
                    className="w-12 h-12 rounded-lg flex items-center justify-center text-2xl shrink-0"
                    style={{ background: product.gradient }}
                  >
                    {product.emoji}
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-[15px]" style={{ color: tokens.brandColor }}>
                      ¥{formatYuan(activeSku.priceCents)}
                    </div>
                    <div className="text-[10px]" style={{ color: tokens.textMuted }}>
                      库存 {activeSku.stock} 件 · 已选：{effectiveColor} / {effectiveSize}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-medium mb-1.5">颜色分类</div>
                  <div className="flex flex-wrap gap-1.5">
                    {colors.map((c) => {
                      const active = c === effectiveColor;
                      return (
                        <button
                          key={c}
                          type="button"
                          disabled={!interactive}
                          onClick={() => setChosenColor(c)}
                          className="px-2.5 py-1 text-[11px] rounded-md border transition"
                          style={{
                            borderColor: active ? tokens.brandColor : "#e2e4e9",
                            color: active ? tokens.brandColor : tokens.textPrimary,
                            backgroundColor: active ? `${tokens.brandColor}14` : "#f8f8f9",
                          }}
                        >
                          {c}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-medium mb-1.5">尺码 / 版本（无货自动置灰）</div>
                  <div className="flex flex-wrap gap-1.5">
                    {sizes.map((sz) => {
                      const skuMatch = product.skus.find(
                        (s) => s.color === effectiveColor && s.size === sz
                      );
                      const override = skuMatch ? runtime.stockOverrides[skuMatch.skuId] : undefined;
                      const stock = override !== undefined ? override : skuMatch?.stock ?? 0;
                      const outOfStock = stock <= 0;
                      const active = sz === effectiveSize;
                      return (
                        <button
                          key={sz}
                          type="button"
                          disabled={!interactive}
                          onClick={() => setChosenSize(sz)}
                          className={`px-2.5 py-1 text-[11px] rounded-md border transition ${
                            outOfStock ? "opacity-45 line-through" : ""
                          }`}
                          style={{
                            borderColor: active ? tokens.brandColor : "#e2e4e9",
                            color: active ? tokens.brandColor : tokens.textPrimary,
                            backgroundColor: active ? `${tokens.brandColor}14` : "#f8f8f9",
                          }}
                        >
                          {sz} {outOfStock ? "(缺货)" : ""}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div
          data-inspect="detail-buy-bar"
          className={`bg-white border-t border-black/8 px-3 pt-2 ${safeBottomClass} flex items-center gap-2 shrink-0`}
        >
          <button
            type="button"
            disabled={!interactive}
            onClick={() => onNavigate?.("scr-cart")}
            className="flex flex-col items-center px-2 text-[10px]"
            style={{ color: tokens.textMuted }}
          >
            <ShoppingCart className="w-4 h-4" />
            <span>购物车</span>
          </button>
          <button
            type="button"
            disabled={!interactive || activeSku.stock <= 0}
            onClick={() => handleAddToCart(false)}
            className="flex-1 py-2 text-[12px] font-semibold text-white rounded-full disabled:opacity-40"
            style={{ backgroundColor: tokens.brandSecondary }}
          >
            加入购物车
          </button>
          <button
            type="button"
            disabled={!interactive || activeSku.stock <= 0}
            onClick={() => handleAddToCart(true)}
            className="flex-1 py-2 text-[12px] font-semibold rounded-full disabled:opacity-40"
            style={btnPrimaryStyle}
          >
            {activeSku.stock <= 0 ? "该规格缺货" : "立即购买"}
          </button>
        </div>

        {toast && (
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-black/80 text-white text-[11px] px-3 py-2 rounded-lg shadow-lg z-30 whitespace-nowrap">
            {toast}
          </div>
        )}
      </div>
    );
  }

  // 4. Cart
  if (screen.template === "taobao-cart") {
    const selectedItems = runtime.cart.filter((i) => i.selected);
    const totalCents = selectedItems.reduce((sum, i) => sum + i.priceCents * i.qty, 0);
    const allSelected = runtime.cart.length > 0 && selectedItems.length === runtime.cart.length;

    const updateQty = (skuId: string, delta: number) => {
      onUpdateRuntime?.((prev) => ({
        ...prev,
        cart: prev.cart
          .map((item) =>
            item.skuId === skuId ? { ...item, qty: Math.max(0, item.qty + delta) } : item
          )
          .filter((item) => item.qty > 0),
      }));
    };

    return (
      <div style={baseStyle} className="w-full h-full flex flex-col overflow-hidden relative">
        <div data-inspect="cart-header" className="bg-white px-3.5 py-2.5 flex items-center justify-between border-b border-black/8 shrink-0">
          <span className="font-bold text-[15px]">购物车 ({runtime.cart.length})</span>
          <span className="text-[11px]" style={{ color: tokens.textMuted }}>
            分精度服务端算价
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          {runtime.cart.length === 0 ? (
            <div style={cardStyle} className="p-8 text-center">
              <div className="text-3xl mb-2">🛒</div>
              <div className="text-xs font-medium mb-2">购物车空空如也</div>
              <button
                type="button"
                disabled={!interactive}
                onClick={() => onNavigate?.("scr-home")}
                style={btnPrimaryStyle}
                className="px-4 py-1.5 text-xs font-medium"
              >
                去首页逛逛
              </button>
            </div>
          ) : (
            runtime.cart.map((item) => (
              <div
                key={item.skuId}
                data-inspect={`cart-row-${item.skuId}`}
                style={cardStyle}
                className="p-2.5 flex items-center gap-2 border border-black/5"
              >
                <button
                  type="button"
                  disabled={!interactive}
                  onClick={() =>
                    onUpdateRuntime?.((prev) => ({
                      ...prev,
                      cart: prev.cart.map((c) =>
                        c.skuId === item.skuId ? { ...c, selected: !c.selected } : c
                      ),
                    }))
                  }
                  className="w-4 h-4 rounded-full border flex items-center justify-center shrink-0"
                  style={{
                    borderColor: item.selected ? tokens.brandColor : "#ccc",
                    backgroundColor: item.selected ? tokens.brandColor : "transparent",
                  }}
                >
                  {item.selected && <Check className="w-3 h-3 text-white" />}
                </button>
                <div className="w-14 h-14 rounded-lg bg-neutral-100 flex items-center justify-center text-2xl shrink-0">
                  {item.emoji}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[11px] font-medium line-clamp-1">{item.title}</div>
                  <div className="text-[10px] inline-block bg-black/5 px-1.5 py-0.5 rounded mt-1" style={{ color: tokens.textMuted }}>
                    {item.specText}
                  </div>
                  <div className="flex items-center justify-between mt-1.5">
                    <span className="font-bold text-[13px]" style={{ color: tokens.brandColor }}>
                      ¥{formatYuan(item.priceCents)}
                    </span>
                    <div className="flex items-center border border-black/10 rounded-md overflow-hidden">
                      <button
                        type="button"
                        disabled={!interactive}
                        onClick={() => updateQty(item.skuId, -1)}
                        className="px-1.5 py-0.5 hover:bg-black/5"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="px-2 text-[11px] font-medium">{item.qty}</span>
                      <button
                        type="button"
                        disabled={!interactive}
                        onClick={() => updateQty(item.skuId, 1)}
                        className="px-1.5 py-0.5 hover:bg-black/5"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        <div
          data-inspect="cart-checkout-bar"
          className="bg-white border-t border-black/8 px-3 py-2 flex items-center justify-between shrink-0"
        >
          <button
            type="button"
            disabled={!interactive}
            onClick={() =>
              onUpdateRuntime?.((prev) => ({
                ...prev,
                cart: prev.cart.map((c) => ({ ...c, selected: !allSelected })),
              }))
            }
            className="flex items-center gap-1.5 text-[11px]"
          >
            <span
              className="w-4 h-4 rounded-full border flex items-center justify-center"
              style={{
                borderColor: allSelected ? tokens.brandColor : "#ccc",
                backgroundColor: allSelected ? tokens.brandColor : "transparent",
              }}
            >
              {allSelected && <Check className="w-3 h-3 text-white" />}
            </span>
            全选
          </button>

          <div className="flex items-center gap-2.5">
            <div className="text-right">
              <span className="text-[10px]" style={{ color: tokens.textMuted }}>
                合计：
              </span>
              <span className="font-bold text-[15px]" style={{ color: tokens.brandColor }}>
                ¥{formatYuan(totalCents)}
              </span>
            </div>
            <button
              type="button"
              disabled={!interactive || selectedItems.length === 0}
              onClick={() => onNavigate?.("scr-checkout")}
              style={btnPrimaryStyle}
              className="px-4 py-1.5 text-[12px] font-semibold disabled:opacity-40"
            >
              去结算 ({selectedItems.length})
            </button>
          </div>
        </div>
        {renderBottomNav("cart")}
      </div>
    );
  }

  // 5. Checkout & Mock Cashier
  if (screen.template === "taobao-checkout") {
    const selectedItems =
      runtime.cart.filter((i) => i.selected).length > 0
        ? runtime.cart.filter((i) => i.selected)
        : [
            {
              skuId: "sku_101_b42",
              spuId: "spu_101",
              title: DEMO_PRODUCTS[0].title,
              specText: "曜石黑 / 42码",
              shop: DEMO_PRODUCTS[0].shop,
              priceCents: 45900,
              qty: 1,
              selected: true,
              emoji: "👟",
            },
          ];
    const totalCents = selectedItems.reduce((s, i) => s + i.priceCents * i.qty, 0);

    const handleConfirmMockPay = () => {
      if (!interactive) return;
      const orderId = `TB${Date.now().toString().slice(-10)}`;
      onUpdateRuntime?.((prev) => {
        const nextStock = { ...prev.stockOverrides };
        for (const item of selectedItems) {
          const prod = DEMO_PRODUCTS.find((p) => p.spuId === item.spuId);
          const baseSku = prod?.skus.find((s) => s.skuId === item.skuId);
          const cur = nextStock[item.skuId] ?? baseSku?.stock ?? 5;
          nextStock[item.skuId] = Math.max(0, cur - item.qty);
        }
        return {
          ...prev,
          stockOverrides: nextStock,
          cart: prev.cart.filter((c) => !c.selected),
          orders: [
            {
              orderId,
              status: "PAID",
              totalCents,
              itemSummary: `${selectedItems[0].title.slice(0, 14)}…（${selectedItems[0].specText}）`,
              qty: selectedItems.reduce((sum, i) => sum + i.qty, 0),
              createdAt: "刚刚",
            },
            ...prev.orders,
          ],
        };
      });
      setPaySheetOpen(false);
      onNavigate?.("scr-orders");
    };

    return (
      <div style={baseStyle} className="w-full h-full flex flex-col overflow-hidden relative">
        <div className="bg-white px-3 py-2.5 flex items-center gap-2 border-b border-black/8 shrink-0">
          <button type="button" disabled={!interactive} onClick={() => onNavigate?.("scr-cart")}>
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="font-bold text-[14px]">确认订单</span>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          <div data-inspect="checkout-address-card" style={cardStyle} className="p-3 flex items-start gap-2.5">
            <span
              className="w-7 h-7 rounded-full text-white flex items-center justify-center shrink-0 mt-0.5"
              style={{ backgroundColor: tokens.brandColor }}
            >
              <MapPin className="w-3.5 h-3.5" />
            </span>
            <div className="text-[11px]">
              <div className="font-semibold text-[12px]">林小森 · 138****8024</div>
              <div style={{ color: tokens.textMuted }} className="mt-0.5">
                浙江省杭州市余杭区文一西路 969 号 3 号楼
              </div>
            </div>
          </div>

          <div data-inspect="checkout-items-card" style={cardStyle} className="p-3 space-y-2.5">
            {selectedItems.map((item) => (
              <div key={item.skuId} className="flex items-center gap-2.5">
                <div className="w-12 h-12 rounded-lg bg-neutral-100 flex items-center justify-center text-xl shrink-0">
                  {item.emoji}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[11px] font-medium line-clamp-1">{item.title}</div>
                  <div className="text-[10px]" style={{ color: tokens.textMuted }}>
                    {item.specText} × {item.qty}
                  </div>
                </div>
                <div className="font-semibold text-[12px]">¥{formatYuan(item.priceCents * item.qty)}</div>
              </div>
            ))}
            <div className="pt-2 border-t border-black/8 flex items-center justify-between text-[11px]">
              <span style={{ color: tokens.textMuted }}>库存策略</span>
              <span className="text-emerald-700 font-medium">下单预占 · 15分钟超时释放</span>
            </div>
          </div>
        </div>

        <div
          data-inspect="checkout-submit-bar"
          className={`bg-white border-t border-black/8 px-3 pt-2 ${safeBottomClass} flex items-center justify-between shrink-0`}
        >
          <div>
            <span className="text-[10px]" style={{ color: tokens.textMuted }}>
              实付：
            </span>
            <span className="font-bold text-[17px]" style={{ color: tokens.brandColor }}>
              ¥{formatYuan(totalCents)}
            </span>
          </div>
          <button
            type="button"
            data-inspect="checkout-submit-btn"
            disabled={!interactive}
            onClick={() => setPaySheetOpen(true)}
            style={btnPrimaryStyle}
            className="px-5 py-2 text-[12px] font-semibold"
          >
            提交订单
          </button>
        </div>

        {paySheetOpen && (
          <div className="absolute inset-0 bg-black/45 flex items-end z-20">
            <div className="bg-white w-full rounded-t-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm">模拟支付收银台（Mock）</span>
                <button
                  type="button"
                  onClick={() => setPaySheetOpen(false)}
                  className="text-xs text-neutral-500"
                >
                  关闭
                </button>
              </div>
              <div className="text-center py-2">
                <div className="text-[11px] text-neutral-500">应付金额（分精度锁定）</div>
                <div className="text-2xl font-bold mt-1" style={{ color: tokens.brandColor }}>
                  ¥{formatYuan(totalCents)}
                </div>
              </div>
              <button
                type="button"
                onClick={handleConfirmMockPay}
                style={btnPrimaryStyle}
                className="w-full py-2.5 text-xs font-semibold"
              >
                确认模拟支付成功（扣减库存并建单）
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // 6. Orders
  if (screen.template === "taobao-orders") {
    return (
      <div style={baseStyle} className="w-full h-full flex flex-col overflow-hidden">
        <div data-inspect="orders-header" className="bg-white px-3.5 py-2.5 flex items-center justify-between border-b border-black/8 shrink-0">
          <span className="font-bold text-[15px]">我的订单</span>
          <span className="text-[10px]" style={{ color: tokens.textMuted }}>
            成交快照锁定
          </span>
        </div>

        <div className="bg-white px-3 py-2 flex items-center justify-around text-[11px] border-b border-black/5 shrink-0">
          <span className="font-semibold" style={{ color: tokens.brandColor }}>
            全部 ({runtime.orders.length})
          </span>
          <span style={{ color: tokens.textMuted }}>待付款</span>
          <span style={{ color: tokens.textMuted }}>待发货</span>
          <span style={{ color: tokens.textMuted }}>待收货</span>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          {runtime.orders.map((ord) => (
            <div key={ord.orderId} data-inspect={`order-card-${ord.orderId}`} style={cardStyle} className="p-3 space-y-2 border border-black/5">
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-mono" style={{ color: tokens.textMuted }}>
                  {ord.orderId}
                </span>
                <span className="font-semibold" style={{ color: tokens.brandColor }}>
                  {ord.status === "PAID" ? "待发货（已支付）" : ord.status === "SHIPPED" ? "已发货" : "待付款"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 rounded-lg bg-black/5 flex items-center justify-center">
                  <Package className="w-5 h-5 text-neutral-500" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[11px] font-medium truncate">{ord.itemSummary}</div>
                  <div className="text-[10px]" style={{ color: tokens.textMuted }}>
                    共 {ord.qty} 件 · {ord.createdAt}
                  </div>
                </div>
                <div className="font-bold text-[13px]">¥{formatYuan(ord.totalCents)}</div>
              </div>
            </div>
          ))}
        </div>

        {renderBottomNav("orders")}
      </div>
    );
  }

  // 7. Dynamic AI-generated custom wireframe screen
  const sections = screen.customSections ?? [
    { id: "s1", type: "header", title: screen.title, subtitle: screen.route },
    { id: "s2", type: "banner", title: "业务说明", subtitle: screen.summary },
    { id: "s3", type: "cta", title: "执行主动作" },
  ];

  return (
    <div style={baseStyle} className="w-full h-full flex flex-col overflow-hidden">
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {sections.map((sec) => {
          if (sec.type === "header") {
            return (
              <div
                key={sec.id}
                data-inspect={`custom-${sec.id}`}
                className="flex items-center justify-between pb-1"
              >
                <div>
                  <div className="font-bold text-[15px]">{sec.title}</div>
                  {sec.subtitle && (
                    <div className="text-[10px]" style={{ color: tokens.textMuted }}>
                      {sec.subtitle}
                    </div>
                  )}
                </div>
                {sec.badge && (
                  <span
                    className="text-[10px] px-2 py-0.5 rounded-full text-white font-medium"
                    style={{ backgroundColor: tokens.brandColor }}
                  >
                    {sec.badge}
                  </span>
                )}
              </div>
            );
          }

          if (sec.type === "search") {
            return (
              <div
                key={sec.id}
                data-inspect={`custom-${sec.id}`}
                style={cardStyle}
                className="px-3 py-2 flex items-center gap-2 border border-black/8"
              >
                <Search className="w-3.5 h-3.5 text-neutral-400" />
                <span className="text-[11px]" style={{ color: tokens.textMuted }}>
                  {sec.title}
                </span>
              </div>
            );
          }

          if (sec.type === "stats") {
            return (
              <div
                key={sec.id}
                data-inspect={`custom-${sec.id}`}
                className="grid grid-cols-3 gap-2"
              >
                {(sec.items ?? ["待办 4", "处理中 7", "完成 19"]).map((stat) => (
                  <div key={stat} style={cardStyle} className="p-2 text-center border border-black/5">
                    <div className="text-[11px] font-semibold" style={{ color: tokens.brandColor }}>
                      {stat}
                    </div>
                  </div>
                ))}
              </div>
            );
          }

          if (sec.type === "banner") {
            return (
              <div
                key={sec.id}
                data-inspect={`custom-${sec.id}`}
                className="p-3 text-white"
                style={{
                  background: `linear-gradient(135deg, ${tokens.brandColor}, ${tokens.brandSecondary})`,
                  borderRadius: `${tokens.radiusPx}px`,
                }}
              >
                <div className="font-semibold text-[12px] flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5" />
                  {sec.title}
                </div>
                {sec.subtitle && <div className="text-[10px] opacity-90 mt-1">{sec.subtitle}</div>}
              </div>
            );
          }

          if (sec.type === "form") {
            return (
              <div key={sec.id} data-inspect={`custom-${sec.id}`} style={cardStyle} className="p-3 space-y-2 border border-black/5">
                <div className="text-[11px] font-semibold">{sec.title}</div>
                {(sec.items ?? ["标题", "详细说明"]).map((field) => (
                  <div key={field} className="space-y-1">
                    <div className="text-[10px]" style={{ color: tokens.textMuted }}>
                      {field}
                    </div>
                    <div className="h-7 rounded-md bg-black/4 border border-black/8 px-2 flex items-center text-[10px] text-neutral-400">
                      请输入...
                    </div>
                  </div>
                ))}
              </div>
            );
          }

          if (sec.type === "list" || sec.type === "grid") {
            return (
              <div key={sec.id} data-inspect={`custom-${sec.id}`} style={cardStyle} className="p-3 space-y-2 border border-black/5">
                <div className="text-[11px] font-semibold">{sec.title}</div>
                <div className={sec.type === "grid" ? "grid grid-cols-2 gap-1.5" : "space-y-1.5"}>
                  {(sec.items ?? ["条目 1", "条目 2"]).map((it) => (
                    <div
                      key={it}
                      className="px-2.5 py-2 rounded-lg bg-black/[0.03] text-[11px] flex items-center justify-between"
                    >
                      <span className="truncate">{it}</span>
                      <ChevronRight className="w-3 h-3 text-neutral-400 shrink-0" />
                    </div>
                  ))}
                </div>
              </div>
            );
          }

          return (
            <button
              key={sec.id}
              type="button"
              disabled={!interactive}
              onClick={() => showToast(`已触发动作：${sec.title}`)}
              data-inspect={`custom-${sec.id}`}
              style={btnPrimaryStyle}
              className="w-full py-2.5 text-[12px] font-semibold shadow-xs"
            >
              {sec.title}
            </button>
          );
        })}
      </div>

      {toast && (
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 bg-black/80 text-white text-[11px] px-3 py-1.5 rounded-lg">
          {toast}
        </div>
      )}
    </div>
  );
});
