import { z } from 'zod';

const text = (max) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[<>\x00-\x1f]/.test(s));
export const catalogInput = z
  .object({
    name: text(100),
    kind: z.enum(['MAIN', 'ADDON']),
    priceSatang: z.number().int().min(0).max(100000000),
    active: z.boolean(),
    sortOrder: z.number().int().min(0).max(10000),
    categoryId: z.string().uuid().nullable().optional(),
  })
  .strict();
export const categoryInput = z
  .object({
    name: text(60),
    billingMode: z.enum(['FREE', 'PAID']),
    parentMainItemId: z.string().uuid().nullable().default(null),
    active: z.boolean(),
    sortOrder: z.number().int().min(0).max(10000),
  })
  .strict()
  .refine((data) => data.billingMode !== 'FREE' || !!data.parentMainItemId);
const lines = z
  .array(
    z
      .object({
        itemId: z.string().uuid(),
        quantity: z.number().int().min(1).max(100),
      })
      .strict(),
  )
  .min(1)
  .max(40)
  .refine((items) => new Set(items.map((i) => i.itemId)).size === items.length);
const note = z
  .string()
  .trim()
  .max(200)
  .refine((s) => !/[<>\x00-\x1f]/.test(s))
  .default('');
export const openBillInput = z
  .object({
    key: z.string().uuid(),
    tableLabel: text(30),
    items: lines,
    note,
  })
  .strict();
export const addItemsInput = z
  .object({
    key: z.string().uuid(),
    version: z.number().int().min(0),
    items: lines,
    note,
  })
  .strict();
export const paymentInput = z
  .object({
    key: z.string().uuid(),
    version: z.number().int().min(0),
    method: z.enum(['CASH', 'TRANSFER', 'MIXED']),
    receivedSatang: z.number().int().min(0).max(100000000),
    transferSatang: z.number().int().min(0).max(100000000).optional(),
  })
  .strict()
  .refine((data) => data.method !== 'MIXED' || data.transferSatang > 0);
export const ticketInput = z.object({ status: z.enum(['PREPARING', 'DONE']) }).strict();
