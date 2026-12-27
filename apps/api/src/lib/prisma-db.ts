import { PrismaClient } from '@prisma/client';
import type { Db, InstrumentDto } from './db';

const prisma = new PrismaClient();

function toDto(row: { symbol: string; name: string; sector: string }): InstrumentDto {
  return { symbol: row.symbol, name: row.name, sector: row.sector };
}

function dateOnly(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

export const prismaDb: Db = {
  async listInstruments() {
    const rows = await prisma.instrument.findMany({ orderBy: { symbol: 'asc' } });
    return rows.map(toDto);
  },

  async listWatchlist() {
    const rows = await prisma.watchlistItem.findMany({
      include: { instrument: true },
      orderBy: { instrument: { symbol: 'asc' } },
    });
    return rows.map((row) => toDto(row.instrument));
  },

  async findInstrument(symbol) {
    const row = await prisma.instrument.findUnique({ where: { symbol } });
    return row ? { id: row.id, ...toDto(row) } : null;
  },

  async addToWatchlist(instrumentId) {
    const existing = await prisma.watchlistItem.findUnique({ where: { instrumentId } });
    if (existing) return 'exists';
    try {
      await prisma.watchlistItem.create({ data: { instrumentId } });
      return 'created';
    } catch (error) {
      // Unique-constraint race: another request added it first.
      if ((error as { code?: string }).code === 'P2002') return 'exists';
      throw error;
    }
  },

  async removeFromWatchlist(symbol) {
    const instrument = await prisma.instrument.findUnique({ where: { symbol } });
    if (!instrument) return false;
    const deleted = await prisma.watchlistItem.deleteMany({
      where: { instrumentId: instrument.id },
    });
    return deleted.count > 0;
  },

  async latestMarketDate() {
    const row = await prisma.marketData.findFirst({
      orderBy: { date: 'desc' },
      select: { date: true },
    });
    return row ? row.date.toISOString().slice(0, 10) : null;
  },

  async marketDateExists(date) {
    const row = await prisma.marketData.findFirst({
      where: { date: dateOnly(date) },
      select: { id: true },
    });
    return row !== null;
  },

  async watchlistWithRows(date) {
    const watchlist = await prisma.watchlistItem.findMany({
      include: {
        instrument: {
          include: {
            marketData: {
              where: { date: { lte: dateOnly(date) } },
              orderBy: { date: 'asc' },
              select: { date: true, close: true, volume: true },
            },
          },
        },
      },
      orderBy: { instrument: { symbol: 'asc' } },
    });
    return watchlist.map(({ instrument }) => ({
      instrument: toDto(instrument),
      rows: instrument.marketData.map((row) => ({
        date: row.date.toISOString().slice(0, 10),
        close: row.close.toString(),
        volume: row.volume.toString(),
      })),
    }));
  },

  async listMarketData(page, limit, symbol) {
    const where = symbol ? { instrument: { symbol } } : undefined;
    const [total, rows] = await Promise.all([
      prisma.marketData.count({ where }),
      prisma.marketData.findMany({
        where,
        include: { instrument: true },
        orderBy: [{ date: 'desc' }, { instrument: { symbol: 'asc' } }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return {
      items: rows.map((row) => ({
        date: row.date.toISOString().slice(0, 10),
        symbol: row.instrument.symbol,
        name: row.instrument.name,
        sector: row.instrument.sector,
        open: row.open.toString(),
        high: row.high.toString(),
        low: row.low.toString(),
        close: row.close.toString(),
        volume: row.volume.toString(),
      })),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    };
  },
};
