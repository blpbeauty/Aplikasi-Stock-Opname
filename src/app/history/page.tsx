"use client";

import { useState, useEffect, useMemo, useRef, useCallback, useDeferredValue } from "react";
import { useAuth } from "@/components/AuthProvider";
import DeliveryBadge from "@/components/DeliveryBadge";
import { useDataSync } from "@/components/DataSyncProvider";
import BottomNav from "@/components/BottomNav";
import EditModal, { EditData } from "@/components/EditModal";
import AddHistoryEntryModal from "@/components/AddHistoryEntryModal";
import HistoryRecord from "@/components/HistoryRecord";
import ConfirmModal from "@/components/ConfirmModal";
import { EmptyState, ListSkeleton } from "@/components/ui";
import {
  getHistoryApi,
  updateEntryApi,
  deleteEntryApi,
  getAllProductsApi,
  getAllLocationsApi,
} from "@/lib/api";
import { HistoryEntry, Product } from "@/lib/types";
import { getCache, setCache, clearCache } from "@/lib/cache";
import { deleteHistoryEntryLocal } from "@/lib/localDb";
import { parseTimestamp } from "@/lib/format";
import { getHistoryMonth, selectHistoryMonth } from "@/lib/historyPeriod";
import {
  RefreshIcon,
  ClipboardIcon,
  SearchIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  PlusIcon,
  XIcon,
} from "@/components/icons";
import toast from "react-hot-toast";

/** Entri maksimum yang dirender per grup sebelum tombol "Tampilkan semua". */
const INITIAL_VISIBLE_ENTRIES = 20;

export default function HistoryPage() {
  const { user } = useAuth();
  const { isReady, lastSyncTime } = useDataSync();
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedEntry, setSelectedEntry] = useState<HistoryEntry | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Add modal state
  const [addModal, setAddModal] = useState<{
    isOpen: boolean;
    location: string;
  }>({
    isOpen: false,
    location: "",
  });

  // Delete modal state
  const [deleteModal, setDeleteModal] = useState<{
    isOpen: boolean;
    entry: HistoryEntry | null;
  }>({
    isOpen: false,
    entry: null,
  });

  // Search & Filter state
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [timeFilter, setTimeFilter] = useState<"week" | "month">("week");
  const [activeMonth, setActiveMonth] = useState("");
  const [selectedLocations, setSelectedLocations] = useState<Set<string>>(new Set());

  // Grup lokasi dilipat secara default
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  // Grup yang entri-nya ditampilkan semua
  const [fullGroups, setFullGroups] = useState<Set<string>>(new Set());

  const [inlineSaving, setInlineSaving] = useState<string | null>(null);
  const initializedGroups = useRef(false);

  const allProductsRef = useRef<Product[] | null>(null);
  const allLocationsRef = useRef<Array<{ locationCode: string; productCount: number }> | null>(
    null
  );

  useEffect(() => {
    if (!user) return;
    // Hydrate cache sinkron terlebih dahulu agar perpindahan tab terasa instan
    const cached = getCache<HistoryEntry[]>("history:ALL:all");
    if (cached) {
      setHistory(cached.data.map(normalizeEntry));
      setLoading(false);
    }

    const cachedProducts = getCache<Product[]>("allProducts");
    if (cachedProducts) allProductsRef.current = cachedProducts.data;
    const cachedLocations = getCache<Array<{ locationCode: string; productCount: number }>>(
      "allLocations"
    );
    if (cachedLocations) allLocationsRef.current = cachedLocations.data;

    // Tunda refresh master lookup modal sejenak agar tidak menyaingi render daftar riwayat
    const idleTimer = window.setTimeout(() => {
      if (!cachedProducts) {
        getAllProductsApi()
          .then((res) => {
            if (res.success && res.products) {
              allProductsRef.current = res.products;
              setCache("allProducts", res.products);
            }
          })
          .catch(() => {});
      }
      if (!cachedLocations) {
        getAllLocationsApi()
          .then((res) => {
            if (res.success && res.locations) {
              allLocationsRef.current = res.locations;
              setCache("allLocations", res.locations);
            }
          })
          .catch(() => {});
      }
    }, 300);

    return () => window.clearTimeout(idleTimer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.email]);

  const normalizeEntry = (e: any): HistoryEntry => ({
    ...e,
    rowId: String(e.rowId ?? ""),
    sessionId: String(e.sessionId ?? ""),
    timestamp: String(e.timestamp ?? ""),
    operator: String(e.operator ?? ""),
    location: String(e.location ?? ""),
    productName: String(e.productName ?? ""),
    sku: String(e.sku ?? ""),
    batch: String(e.batch ?? ""),
    qty: Number(e.qty) || 0,
    edited: String(e.edited ?? ""),
    editTimestamp: String(e.editTimestamp ?? ""),
    formula: String(e.formula ?? ""),
  });

  const fetchHistory = async () => {
    if (!user) return;
    const ck = `history:ALL:all`;
    const cached = getCache<HistoryEntry[]>(ck);
    if (cached) {
      setHistory(cached.data.map(normalizeEntry));
      setLoading(false);
    }

    try {
      const result = await getHistoryApi(user.email, undefined, true);
      if (result.success && result.history) {
        const normalized = result.history.map(normalizeEntry);
        setHistory(normalized);
        setCache(ck, normalized);
      } else if (!cached) {
        toast.error(result.message || "Gagal mengambil riwayat");
      }
    } catch (error) {
      console.error("Fetch history error:", error);
      if (!cached) toast.error("Terjadi kesalahan saat mengambil riwayat");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isReady || !user) return;
    const refresh = () => void fetchHistory();
    refresh();
    window.addEventListener("outbox-change", refresh);
    return () => window.removeEventListener("outbox-change", refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady, lastSyncTime, user?.email]);

  useEffect(() => {
    const refreshPeriod = () => setActiveMonth(getHistoryMonth());
    refreshPeriod();
    const timer = window.setInterval(refreshPeriod, 60_000);
    window.addEventListener("focus", refreshPeriod);
    document.addEventListener("visibilitychange", refreshPeriod);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshPeriod);
      document.removeEventListener("visibilitychange", refreshPeriod);
    };
  }, []);

  useEffect(() => {
    setSelectedLocations(new Set());
    setIsModalOpen(false);
    setSelectedEntry(null);
    setDeleteModal({ isOpen: false, entry: null });
    initializedGroups.current = false;
    setAddModal({ isOpen: false, location: "" });
  }, [activeMonth]);

  const currentHistory = useMemo(
    () => selectHistoryMonth(history, activeMonth),
    [history, activeMonth]
  );

  useEffect(() => {
    if (initializedGroups.current || !currentHistory.length) return;
    initializedGroups.current = true;
    const savedLocation = localStorage.getItem(`lastSaveLocation:${user?.email}`);
    const newest = currentHistory.reduce((latest, row) =>
      (parseTimestamp(row.timestamp)?.getTime() || 0) >
      (parseTimestamp(latest.timestamp)?.getTime() || 0)
        ? row
        : latest
    );
    const location = currentHistory.some((row) => row.location === savedLocation)
      ? savedLocation!
      : newest.location;
    setExpandedGroups(new Set([location]));
  }, [currentHistory, user?.email]);

  const toggleLocation = (locName: string) => {
    setSelectedLocations((prev) => {
      const next = new Set(prev);
      if (next.has(locName)) next.delete(locName);
      else next.add(locName);
      return next;
    });
  };

  const historyForPeriodAndSearch = useMemo(() => {
    let result = history;

    const now = Date.now();
    const thresholdDays = timeFilter === "week" ? 7 : 30;
    const minTimestamp = now - thresholdDays * 24 * 60 * 60 * 1000;

    result = result.filter((e) => {
      const ts = parseTimestamp(e.timestamp)?.getTime();
      if (!ts) return true;
      return ts >= minTimestamp;
    });

    const trimmedQuery = String(deferredSearchQuery || "").trim().toLowerCase();
    if (trimmedQuery) {
      result = result.filter(
        (e) =>
          String(e.productName || "").toLowerCase().includes(trimmedQuery) ||
          String(e.sku || "").toLowerCase().includes(trimmedQuery) ||
          String(e.batch || "").toLowerCase().includes(trimmedQuery) ||
          String(e.location || "").toLowerCase().includes(trimmedQuery) ||
          String(e.operator || "").toLowerCase().includes(trimmedQuery) ||
          String(e.formula || "").toLowerCase().includes(trimmedQuery)
      );
    }

    return [...result].sort((a, b) => {
      const ta = parseTimestamp(a.timestamp)?.getTime() || 0;
      const tb = parseTimestamp(b.timestamp)?.getTime() || 0;
      return tb - ta;
    });
  }, [history, timeFilter, deferredSearchQuery]);

  const getArea = (location: string) => String(location || "").split("/").slice(0, 2).join("/");
  const areaGroups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of history) {
      const area = getArea(entry.location);
      if (area) counts.set(area, 0);
    }
    for (const entry of historyForPeriodAndSearch) {
      const area = getArea(entry.location);
      if (area) counts.set(area, (counts.get(area) || 0) + 1);
    }
    return Array.from(counts, ([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [history, historyForPeriodAndSearch]);
  const filteredHistory = useMemo(
    () => selectedLocations.size
      ? historyForPeriodAndSearch.filter((entry) => selectedLocations.has(getArea(entry.location)))
      : historyForPeriodAndSearch,
    [historyForPeriodAndSearch, selectedLocations]
  );

  // Grouped by location
  const groupedHistory = useMemo(() => {
    const groups = new Map<string, HistoryEntry[]>();
    filteredHistory.forEach((e) => {
      if (!groups.has(e.location)) groups.set(e.location, []);
      groups.get(e.location)!.push(e);
    });
    return Array.from(groups.entries()).sort((a, b) => {
      const latestA = Math.max(...a[1].map((e) => parseTimestamp(e.timestamp)?.getTime() || 0));
      const latestB = Math.max(...b[1].map((e) => parseTimestamp(e.timestamp)?.getTime() || 0));
      return latestB - latestA;
    });
  }, [filteredHistory]);

  // Summary stats
  const summary = useMemo(() => {
    const totalQty = filteredHistory.reduce((s, e) => s + (Number(e.qty) || 0), 0);
    return {
      count: filteredHistory.length,
      locCount: groupedHistory.length,
      totalQty,
    };
  }, [filteredHistory, groupedHistory]);

  const isGroupExpanded = (loc: string) => {
    if (String(deferredSearchQuery || "").trim()) return true;
    return expandedGroups.has(loc);
  };

  const toggleGroup = (loc: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(loc)) next.delete(loc);
      else next.add(loc);
      return next;
    });
  };

  const handleEdit = useCallback((entry: HistoryEntry) => {
    setSelectedEntry(entry);
    setIsModalOpen(true);
  }, []);

  const promptDelete = useCallback((entry: HistoryEntry) => {
    setDeleteModal({ isOpen: true, entry });
  }, []);

  const confirmDelete = async () => {
    if (!deleteModal.entry) return;
    const entry = deleteModal.entry;
    setDeleteModal({ isOpen: false, entry: null });

    const prev = [...history];
    const updated = history.filter((e) => e.rowId !== entry.rowId);
    setHistory(updated);

    const ck = `history:ALL:all`;
    setCache(ck, updated);
    clearCache("products:");

    if (entry.rowId.startsWith("optimistic_")) {
      deleteHistoryEntryLocal(entry.rowId).catch(() => {});
      toast.success("Entri dihapus");
      return;
    }

    let undone = false;
    toast(
      (t) => (
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold">Entri dihapus</span>
          <button
            onClick={() => {
              undone = true;
              toast.dismiss(t.id);
              setHistory(prev);
              setCache(ck, prev);
            }}
            className="h-8 px-3 bg-gradient-to-r from-[#0E838C] to-[#14B8A6] text-white text-xs font-bold rounded-lg whitespace-nowrap"
          >
            Batalkan
          </button>
        </div>
      ),
      { duration: 5000, id: `undo-${entry.rowId}` }
    );

    await new Promise((r) => setTimeout(r, 5500));
    if (undone) return;

    try {
      const result = await deleteEntryApi(entry.rowId);
      if (!result.success) {
        if (/tidak ditemukan/i.test(result.message || "")) {
          deleteHistoryEntryLocal(entry.rowId).catch(() => {});
          return;
        }
        setHistory(prev);
        setCache(ck, prev);
        toast.error(result.message || "Gagal menghapus, data dikembalikan");
      }
    } catch {
      setHistory(prev);
      setCache(ck, prev);
      toast.error("Gagal menghapus, data dikembalikan");
    }
  };

  const handleSaveEdit = async (data: EditData) => {
    if (!selectedEntry) return;
    const editTimestamp = new Date().toISOString();
    setIsModalOpen(false);
    setInlineSaving(selectedEntry.rowId);

    try {
      const result = await updateEntryApi(
        selectedEntry.rowId,
        selectedEntry.sessionId,
        data.newQty,
        editTimestamp,
        {
          productName: data.productName,
          sku: data.sku,
          batch: data.batch,
          formula: data.formula,
          location: data.location,
        }
      );
      if (!result.success) {
        setInlineSaving(null);
        toast.error(result.message || "Gagal mengupdate, data tidak diubah");
        return;
      }
    } catch {
      setInlineSaving(null);
      toast.error("Gagal mengupdate, data tidak diubah");
      return;
    }

    const updated = history.map((e) =>
      e.rowId === selectedEntry.rowId
        ? {
            ...e,
            productName: data.productName ?? e.productName,
            sku: data.sku ?? e.sku,
            batch: data.batch ?? e.batch,
            location: data.location ?? e.location,
            qty: data.newQty,
            formula: data.formula ?? e.formula,
            edited: "Yes",
            editTimestamp,
          }
        : e
    );
    setHistory(updated);
    setCache(`history:ALL:all`, updated);
    clearCache("products:");
    setInlineSaving(null);
    if (data.location) {
      setExpandedGroups((prev) => new Set(prev).add(data.location!));
      toast.success(`Perubahan ke ${data.location} tersimpan di perangkat`);
    }
  };

  const handleAddSuccess = (newEntry: HistoryEntry) => {
    setExpandedGroups((prev) => new Set(prev).add(newEntry.location));
    localStorage.setItem(`lastSaveLocation:${user?.email}`, newEntry.location);
    const updated = [newEntry, ...history];
    setHistory(updated);
    setCache(`history:ALL:all`, updated);
    if (user?.email) {
      setCache(`history:${user.email}:all`, updated);
    }
    clearCache("products:");
  };

  const saveInlineQty = useCallback(
    async (
      entry: HistoryEntry,
      newQty: number,
      newFormula: string
    ): Promise<boolean> => {
      if (newQty === entry.qty && newFormula === (entry.formula || "")) {
        return true;
      }
      setInlineSaving(entry.rowId);
      const editTimestamp = new Date().toISOString();

      try {
        const result = await updateEntryApi(
          entry.rowId,
          entry.sessionId,
          newQty,
          editTimestamp,
          {
            formula: newFormula,
          }
        );
        if (!result.success) {
          setInlineSaving(null);
          toast.error(result.message || "Gagal update qty, data tidak diubah");
          return false;
        }
      } catch {
        setInlineSaving(null);
        toast.error("Gagal update qty, data tidak diubah");
        return false;
      }

      setHistory((prev) => {
        const updated = prev.map((e) =>
          e.rowId === entry.rowId
            ? { ...e, qty: newQty, formula: newFormula, edited: "Yes", editTimestamp }
            : e
        );
        setCache(`history:ALL:all`, updated);
        return updated;
      });
      clearCache("products:");
      setInlineSaving(null);
      return true;
    },
    []
  );

  const activeAreas = areaGroups.filter(
    (g) => g.name === "CEN/PARAS" || g.name === "CEN/PAYU"
  );

  return (
    <div className="max-w-md mx-auto min-h-dvh bg-gradient-to-b from-[#D7F4F4] via-[#ECF9F9] to-[#F4FCFC] text-[#0D3B40] pb-20 sm:border-x sm:border-[#8ADBD9]/65 font-sans antialiased">
      {/* ============================================================== */}
      {/* 1. UNIFIED AQUA PASTEL STICKY HEADER & FILTERS                 */}
      {/* ============================================================== */}
      <div className="sticky top-0 z-30 bg-gradient-to-b from-[#D5F4F3] via-[#E4F8F8] to-[#EEFAFA] border-b border-[#8ADBD9]/65 shadow-subtle">
        <header className="min-h-[44px] px-3 py-1 border-b border-[#8ADBD9]/45 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-[13px] font-bold text-[#0D3B40] tracking-tight truncate">
              Riwayat Opname
            </h1>
            <p className="text-[11px] text-[#487277] truncate">
              PARAS &amp; PAYU
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="font-mono text-[11px] bg-[#C7EEED] border border-[#7ED4D3]/80 text-[#0B666E] px-2 py-0.5 rounded-full font-semibold tabular-nums tnum">
              {summary.totalQty.toLocaleString("id-ID")} Pcs · {summary.locCount} Rak
            </div>

            <button
              type="button"
              onClick={() => fetchHistory()}
              disabled={loading}
              className="w-8 h-8 flex items-center justify-center rounded-xl bg-white/85 border border-[#8ADBD9]/75 hover:bg-white text-[#0D3B40] disabled:opacity-40 active:scale-[0.96] transition-transform"
              aria-label="Muat ulang riwayat"
              title="Muat ulang"
            >
              <RefreshIcon className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </header>

        {/* Search & Filter Controls */}
        <div className="px-2.5 py-1.5 space-y-1.5">
          <div className="relative flex items-center">
            <SearchIcon className="w-3.5 h-3.5 text-[#487277] absolute left-3 pointer-events-none" />
            <label htmlFor="history-search" className="sr-only">
              Cari riwayat
            </label>
            <input
              id="history-search"
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Nama, SKU, batch, lokasi"
              autoComplete="off"
              className="w-full h-9 pl-9 pr-9 bg-white border border-[#9CE0DF]/85 rounded-xl text-[13px] text-[#0D3B40] placeholder:text-[#6B9498] focus:outline-none focus:border-[#0E838C] focus:ring-2 focus:ring-[#14B8A6]/20 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Bersihkan pencarian"
                className="absolute right-0.5 w-8 h-8 flex items-center justify-center rounded-lg text-[#487277] hover:text-[#0D3B40]"
              >
                <XIcon className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <p className="text-xs text-[#355D62] leading-relaxed">
            Periode {timeFilter === "week" ? "7" : "30"} hari terakhir · {new Date(Date.now() - (timeFilter === "week" ? 7 : 30) * 86400000).toLocaleDateString("id-ID")} – {new Date().toLocaleDateString("id-ID")}. Total mengikuti filter aktif.
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Segmented Period Filter */}
            <div className="flex items-center p-0.5 bg-[#D8F3F2] border border-[#9BE0DF]/65 rounded-xl shrink-0 text-[11px] font-medium gap-0.5">
              <button
                type="button"
                onClick={() => setTimeFilter("week")}
                aria-pressed={timeFilter === "week"}
                className={`h-7 px-2.5 rounded-lg transition-colors active:scale-[0.98] ${
                  timeFilter === "week"
                    ? "bg-white text-[#0D3B40] font-semibold shadow-subtle"
                    : "text-[#487277] hover:text-[#0D3B40]"
                }`}
              >
                7 Hari
              </button>
              <button
                type="button"
                onClick={() => setTimeFilter("month")}
                aria-pressed={timeFilter === "month"}
                className={`h-7 px-2.5 rounded-lg transition-colors active:scale-[0.98] ${
                  timeFilter === "month"
                    ? "bg-white text-[#0D3B40] font-semibold shadow-subtle"
                    : "text-[#487277] hover:text-[#0D3B40]"
                }`}
              >
                30 Hari
              </button>
            </div>

            {/* Area Gudang Filter Chips (CEN/PARAS & CEN/PAYU) */}
            {activeAreas.length > 0 && (
              <div
                className="flex items-center gap-1 shrink-0"
                role="group"
                aria-label="Filter area gudang"
              >
                {activeAreas.map((group) => {
                  const isSelected = selectedLocations.has(group.name);
                  return (
                    <button
                      key={group.name}
                      type="button"
                      onClick={() => toggleLocation(group.name)}
                      className={`h-8 px-2 rounded-xl border text-[11px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap active:scale-[0.98] ${
                        isSelected
                          ? "bg-gradient-to-r from-[#0E838C] to-[#14B8A6] text-white border-[#0E838C] shadow-subtle"
                          : "bg-[#D5F4F3] text-[#0B666E] border-[#82D6D5]/75 hover:bg-[#C2ECEB]"
                      }`}
                    >
                      <span className="font-mono text-[11px]">{group.name}</span>
                      <span
                        className={`font-mono text-[10px] px-1 py-[1px] rounded tabular-nums tnum ${
                          isSelected
                            ? "bg-white/20 text-white"
                            : "bg-white text-[#0B666E]"
                        }`}
                      >
                        {group.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ============================================================== */}
      {/* 2. GROUPED HISTORY LIST                                        */}
      {/* ============================================================== */}
      <main className="p-2.5 space-y-2">
        <div className="flex items-center justify-between text-[11px] text-[#487277] px-0.5">
          <span>
            Menampilkan{" "}
            <strong className="font-mono font-bold text-[#0D3B40] tnum">
              {summary.count.toLocaleString("id-ID")}
            </strong>{" "}
            entri di{" "}
            <strong className="font-mono font-bold text-[#0D3B40] tnum">
              {summary.locCount}
            </strong>{" "}
            lokasi
          </span>
          {(searchQuery || selectedLocations.size > 0) && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setSelectedLocations(new Set());
              }}
              className="h-7 px-2 -mr-1 rounded-lg font-semibold text-[11px] text-[#0B666E] hover:bg-[#D5F4F3]/70 transition-colors"
            >
              Reset Filter
            </button>
          )}
        </div>

        {loading && history.length === 0 ? (
          <ListSkeleton rows={5} />
        ) : groupedHistory.length === 0 ? (
          <div>
          <EmptyState
            icon={<ClipboardIcon className="w-5 h-5" />}
            title="Tidak ada hasil opname"
            description={
              searchQuery || selectedLocations.size > 0
                ? "Tidak ada hasil yang cocok dengan filter yang dipilih."
                : "Belum ada produk yang dicatat pada periode ini."
            }
          />
          {timeFilter === "week" && (
            <button type="button" onClick={() => setTimeFilter("month")} className="mt-3 w-full min-h-12 rounded-xl border border-[#9CE0DF] bg-white text-sm font-semibold text-[#0B666E]">
              Perluas pencarian ke 30 hari
            </button>
          )}
          </div>
        ) : (
          groupedHistory.map(([loc, entries]) => {
            const totalQty = entries.reduce((sum, entry) => sum + (Number(entry.qty) || 0), 0);
            const expanded = isGroupExpanded(loc);
            const showAll = fullGroups.has(loc);
            const visibleEntries = showAll
              ? entries
              : entries.slice(0, INITIAL_VISIBLE_ENTRIES);

            return (
              <section
                key={loc}
                data-location={loc}
                className="bg-white border border-[#9BE0DF]/75 shadow-subtle rounded-2xl overflow-hidden"
              >
                {/* Compact Location Group Header */}
                <button
                  type="button"
                  onClick={() => toggleGroup(loc)}
                  aria-expanded={expanded}
                  aria-label={`${expanded ? "Tutup" : "Buka"} grup ${loc}`}
                  className="w-full min-h-[42px] px-3 py-1.5 bg-gradient-to-r from-[#E4F8F8] to-[#F3FCFC] hover:from-[#D5F4F3] hover:to-[#E8F9F9] flex items-center justify-between gap-2 text-left transition-colors"
                >
                  <div className="min-w-0 flex-1 flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono text-[11px] font-semibold bg-[#D5F4F3] text-[#0B666E] border border-[#82D6D5]/75 px-1.5 py-0.5 rounded-md uppercase tnum">
                      {loc}
                    </span>
                    <span className="font-mono text-[11px] text-[#487277] tabular-nums tnum">
                      {entries.length} SKU ·{" "}
                      <strong className="font-bold text-[#0D3B40]">
                        {totalQty.toLocaleString("id-ID")} Pcs
                      </strong>
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <DeliveryBadge rowIds={entries.map((entry) => entry.rowId)} />
                    {expanded ? (
                      <ChevronDownIcon className="w-4 h-4 text-[#487277]" />
                    ) : (
                      <ChevronRightIcon className="w-4 h-4 text-[#487277]" />
                    )}
                  </div>
                </button>

                {expanded && (
                  <div className="border-t border-[#9BE0DF]/50 divide-y divide-[#9BE0DF]/40">
                    {visibleEntries.map((entry) => (
                      <HistoryRecord
                        key={entry.rowId}
                        entry={entry}
                        saving={inlineSaving === entry.rowId}
                        onEdit={handleEdit}
                        onDelete={promptDelete}
                        onSaveCount={saveInlineQty}
                      />
                    ))}

                    {entries.length > INITIAL_VISIBLE_ENTRIES && !showAll && (
                      <button
                        type="button"
                        onClick={() => setFullGroups((prev) => new Set(prev).add(loc))}
                        className="w-full min-h-[38px] px-3 bg-[#EEFBFB] hover:bg-[#D5F4F3]/70 text-[11px] font-semibold text-[#0B666E] flex items-center justify-center transition-colors"
                      >
                        Tampilkan semua {entries.length.toLocaleString("id-ID")} entri
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setAddModal({ isOpen: true, location: loc })}
                      aria-label={`Tambah produk di ${loc}`}
                      className="w-full min-h-[38px] px-3 bg-[#EEFBFB] hover:bg-[#D5F4F3]/70 text-[11px] font-semibold text-[#0D3B40] flex items-center justify-center gap-1 transition-colors"
                    >
                      <PlusIcon className="w-3.5 h-3.5 text-[#0E838C]" />
                      <span>Tambah Produk di Rak {loc}</span>
                    </button>
                  </div>
                )}
              </section>
            );
          })
        )}
      </main>

      {/* Modal edit */}
      {selectedEntry && (
        <EditModal
          entry={selectedEntry}
          isOpen={isModalOpen}
          onClose={() => {
            setIsModalOpen(false);
            setSelectedEntry(null);
          }}
          onSave={handleSaveEdit}
          allProducts={allProductsRef.current || undefined}
        />
      )}

      {/* Modal tambah produk di lokasi */}
      {addModal.isOpen && (
        <AddHistoryEntryModal
          isOpen={addModal.isOpen}
          initialLocation={addModal.location}
          onClose={() => setAddModal({ isOpen: false, location: "" })}
          onSuccess={handleAddSuccess}
          allProducts={allProductsRef.current || undefined}
        />
      )}

      {/* Konfirmasi hapus */}
      <ConfirmModal
        isOpen={deleteModal.isOpen}
        title="Hapus Riwayat Opname?"
        message={`Apakah Anda yakin ingin menghapus catatan produk "${deleteModal.entry?.productName}" (Qty: ${deleteModal.entry?.qty})?`}
        confirmText="Hapus Entri"
        cancelText="Batal"
        isDanger
        onConfirm={confirmDelete}
        onClose={() => setDeleteModal({ isOpen: false, entry: null })}
      />

      <BottomNav activePage="history" />
    </div>
  );
}
