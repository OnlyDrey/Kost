import { mkdirSync, unlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { randomUUID } from "crypto";
import { HttpStatus, Injectable } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { DomainException, throwVersionConflict } from "../../common/errors";
import { buildPaginatedResult, normalizePagination } from "../../common/pagination";
import { getEnv } from "../../config/env";
import { Atomic, PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../authorization/authorization.service";
import type {
  CreateRegisterItemDto,
  UpdateRegisterItemDto,
  UploadRegisterArtworkDto,
} from "./registers.dto";

export type RegisterType = "categories" | "vendors" | "methods";

const MAX_IMAGE_BYTES = 1_048_576; // 1MB

function detectImageExtension(buf: Buffer): "png" | "jpg" | "webp" | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return "png";
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpg";
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

@Injectable()
export class RegistersService {
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
  ) {}

  private assertValidType(type: string): RegisterType {
    if (type === "categories" || type === "vendors" || type === "methods") {
      return type;
    }
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_REGISTER_TYPE",
      "Register type must be one of: categories, vendors, methods.",
    );
  }

  private validateArtwork(kind?: string, value?: string): void {
    if (kind === "text" && value && [...value.trim()].length > 2) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_ARTWORK_INITIALS",
        "Text artwork supports up to 2 initials.",
      );
    }
  }

  async list(
    auth: AuthContext,
    rawType: string,
    query: { page?: string; pageSize?: string; search?: string; includeArchived?: string },
  ) {
    const type = this.assertValidType(rawType);
    await this.authz.assertPermission(auth, { module: "registers", action: "read" });
    // FR-033: Default 5 items per page; live search across all records
    const params = normalizePagination(query, 5);
    const includeArchived = query.includeArchived === "true";

    const where = {
      householdId: auth.householdId,
      ...(includeArchived ? {} : { isArchived: false }),
      ...(params.search
        ? {
            OR: [
              { name: { contains: params.search } },
              { description: { contains: params.search } },
            ],
          }
        : {}),
    };

    if (type === "categories") {
      const [items, total] = await Promise.all([
        this.prisma.category.findMany({
          where,
          orderBy: { name: "asc" },
          skip: (params.page - 1) * params.pageSize,
          take: params.pageSize,
          include: { defaultAllocationRule: { select: { id: true, name: true } } },
        }),
        this.prisma.category.count({ where }),
      ]);
      return buildPaginatedResult(items, total, params);
    }
    if (type === "vendors") {
      const [items, total, canWrite] = await Promise.all([
        this.prisma.vendor.findMany({
          where,
          orderBy: { name: "asc" },
          skip: (params.page - 1) * params.pageSize,
          take: params.pageSize,
        }),
        this.prisma.vendor.count({ where }),
        this.authz.hasPermission(auth, { module: "registers", action: "write" }),
      ]);
      return { ...buildPaginatedResult(items, total, params), canWrite };
    }
    const [items, total] = await Promise.all([
      this.prisma.paymentMethod.findMany({
        where,
        orderBy: { name: "asc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      this.prisma.paymentMethod.count({ where }),
    ]);
    return buildPaginatedResult(items, total, params);
  }

  /**
   * A category's default rule decides how its bills are shared in every group, so changing it needs
   * the same permission as changing a household-wide rule, and only such a rule can be chosen.
   */
  private async assertDefaultRule(auth: AuthContext, ruleId: string | null): Promise<void> {
    await this.authz.assertMayChangeAllocation(auth, null);
    if (ruleId && !(await this.prisma.allocationRule.findFirst({ where: { id: ruleId, householdId: auth.householdId, groupId: null, isArchived: false } }))) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "INVALID_ALLOCATION_RULE", "Allocation rule unavailable for categories.");
    }
  }

  @Atomic
  async create(auth: AuthContext, rawType: string, dto: CreateRegisterItemDto) {
    const type = this.assertValidType(rawType);
    await this.authz.assertPermission(auth, { module: "registers", action: "write" });
    this.validateArtwork(dto.artworkKind, dto.artworkValue);
    if (type === "categories" && dto.defaultAllocationRuleId) await this.assertDefaultRule(auth, dto.defaultAllocationRuleId);

    const baseData = {
      householdId: auth.householdId,
      name: dto.name.trim(),
      description: dto.description?.trim() ?? "",
      artworkKind: dto.artworkKind ?? "auto",
      artworkValue: dto.artworkValue?.trim() ?? "",
      artworkColor: dto.artworkColor ?? "auto",
    };

    const created =
      type === "categories"
        ? await this.prisma.category.create({
            data: {
              ...baseData,
              defaultAllocationRuleId: dto.defaultAllocationRuleId ?? null,
            },
          })
        : type === "vendors"
          ? await this.prisma.vendor.create({ data: baseData })
          : await this.prisma.paymentMethod.create({ data: baseData });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "registers",
      entityType: type,
      entityId: created.id,
      action: "CREATE",
      subject: created.name,
      after: created,
    });
    return created;
  }

  @Atomic
  async update(auth: AuthContext, rawType: string, id: string, dto: UpdateRegisterItemDto) {
    const type = this.assertValidType(rawType);
    await this.authz.assertPermission(auth, { module: "registers", action: "write" });
    this.validateArtwork(dto.artworkKind, dto.artworkValue);

    const updateData = {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
      ...(dto.artworkKind !== undefined ? { artworkKind: dto.artworkKind } : {}),
      ...(dto.artworkValue !== undefined ? { artworkValue: dto.artworkValue.trim() } : {}),
      ...(dto.artworkColor !== undefined ? { artworkColor: dto.artworkColor } : {}),
      ...(dto.isArchived !== undefined ? { isArchived: dto.isArchived } : {}),
      version: { increment: 1 },
    };

    if (type === "categories") {
      const existing = await this.prisma.category.findUnique({ where: { id } });
      if (!existing || existing.householdId !== auth.householdId) {
        throw new DomainException(HttpStatus.NOT_FOUND, "NOT_FOUND", "Category not found.");
      }
      if (existing.version !== dto.version) throwVersionConflict(existing.version, "Category");
      if (dto.defaultAllocationRuleId !== undefined && dto.defaultAllocationRuleId !== existing.defaultAllocationRuleId) {
        await this.assertDefaultRule(auth, dto.defaultAllocationRuleId);
      }
      const updated = await this.prisma.category.update({
        where: { id },
        data: {
          ...updateData,
          ...(dto.defaultAllocationRuleId !== undefined
            ? { defaultAllocationRuleId: dto.defaultAllocationRuleId }
            : {}),
        },
      });
      await this.audit.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        module: "registers",
        entityType: type,
        entityId: id,
        action: "UPDATE",
        subject: updated.name,
        before: existing,
        after: updated,
      });
      return updated;
    }

    if (type === "vendors") {
      const existing = await this.prisma.vendor.findUnique({ where: { id } });
      if (!existing || existing.householdId !== auth.householdId) {
        throw new DomainException(HttpStatus.NOT_FOUND, "NOT_FOUND", "Vendor not found.");
      }
      if (existing.version !== dto.version) throwVersionConflict(existing.version, "Vendor");
      const updated = await this.prisma.vendor.update({ where: { id }, data: updateData });
      await this.audit.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        module: "registers",
        entityType: type,
        entityId: id,
        action: "UPDATE",
        subject: updated.name,
        before: existing,
        after: updated,
      });
      return updated;
    }

    const existing = await this.prisma.paymentMethod.findUnique({ where: { id } });
    if (!existing || existing.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "NOT_FOUND", "Payment method not found.");
    }
    if (existing.version !== dto.version) throwVersionConflict(existing.version, "PaymentMethod");
    const updated = await this.prisma.paymentMethod.update({ where: { id }, data: updateData });
    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "registers",
      entityType: type,
      entityId: id,
      action: "UPDATE",
      subject: updated.name,
      before: existing,
      after: updated,
    });
    return updated;
  }

  async uploadArtworkImage(
    auth: AuthContext,
    rawType: string,
    id: string,
    dto: UploadRegisterArtworkDto,
  ) {
    const type = this.assertValidType(rawType);
    await this.authz.assertPermission(auth, { module: "registers", action: "write" });

    const cleanBase64 = dto.imageBase64.replace(/^data:image\/[a-z]+;base64,/i, "");
    const buf = Buffer.from(cleanBase64, "base64");
    if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_IMAGE_SIZE",
        "Artwork image must be non-empty and at most 1MB.",
      );
    }
    const ext = detectImageExtension(buf);
    if (!ext) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "UNSUPPORTED_IMAGE_FORMAT",
        "Only PNG, JPEG, and WebP images are supported.",
      );
    }

    const env = getEnv();
    const artworkDir = join(env.UPLOAD_DIR, "artwork");
    mkdirSync(artworkDir, { recursive: true });
    const fileName = `${randomUUID()}.${ext}`;
    const fullPath = join(artworkDir, fileName);
    writeFileSync(fullPath, buf);

    const data = {
      artworkKind: "image",
      artworkValue: fileName,
      artworkImagePath: fullPath,
      ...(dto.artworkColor ? { artworkColor: dto.artworkColor } : {}),
      version: { increment: 1 },
    };

    if (type === "categories") {
      const existing = await this.prisma.category.findUnique({ where: { id } });
      if (!existing || existing.householdId !== auth.householdId) {
        unlinkSync(fullPath);
        throw new DomainException(HttpStatus.NOT_FOUND, "NOT_FOUND", "Category not found.");
      }
      return this.prisma.category.update({ where: { id }, data });
    }
    if (type === "vendors") {
      const existing = await this.prisma.vendor.findUnique({ where: { id } });
      if (!existing || existing.householdId !== auth.householdId) {
        unlinkSync(fullPath);
        throw new DomainException(HttpStatus.NOT_FOUND, "NOT_FOUND", "Vendor not found.");
      }
      return this.prisma.vendor.update({ where: { id }, data });
    }
    const existing = await this.prisma.paymentMethod.findUnique({ where: { id } });
    if (!existing || existing.householdId !== auth.householdId) {
      unlinkSync(fullPath);
      throw new DomainException(HttpStatus.NOT_FOUND, "NOT_FOUND", "Payment method not found.");
    }
    return this.prisma.paymentMethod.update({ where: { id }, data });
  }
}
