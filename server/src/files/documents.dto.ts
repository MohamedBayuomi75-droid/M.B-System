import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { DOC_PREFIXES } from './doc-prefix';
import { EXPIRY_FILTERS } from './expiry';
import { FOLDER_KINDS, SECTION_IDS } from './folder-rules';

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const FOLDER_RE = new RegExp(`^(${FOLDER_KINDS.join('|')}):[^\\s:][^:]{0,118}$`);

export class DocumentListQueryDto {
  @ApiPropertyOptional({ enum: DOC_PREFIXES }) @IsOptional() @IsIn(DOC_PREFIXES) prefix?: string;
  @ApiPropertyOptional({ enum: SECTION_IDS, description: 'قسم الأرشيف: مستندات بادئته ومعاها اللي في مجلداته' }) @IsOptional() @IsIn(SECTION_IDS) section?: string;
  @ApiPropertyOptional({ example: 'supplier:s1', description: 'مجلد: النوع والمعرّف' }) @IsOptional() @Matches(FOLDER_RE) folder?: string;
  @ApiPropertyOptional({ description: 'تقسيم جوه المجلد (من تفاصيل المجلد)' }) @IsOptional() @IsString() @MaxLength(120) sub?: string;
  @ApiPropertyOptional({ description: 'مستندات مشروع من كل الأقسام (بعد فلتر الصلاحيات)' }) @IsOptional() @IsString() @MaxLength(120) projectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) collection?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) recordId?: string;
  @ApiPropertyOptional({ description: 'بحث في الرقم والعنوان والنوع واسم الملف واسم السجل الأصلي' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional({ description: 'نوع المستند بالظبط' }) @IsOptional() @IsString() @MaxLength(60) docType?: string;
  @ApiPropertyOptional({ example: '2027-01-01', description: 'من تاريخ المستند (تاريخ الإصدار، وإلا تاريخ الرفع)' }) @IsOptional() @Matches(DATE_RE) from?: string;
  @ApiPropertyOptional({ example: '2027-12-31' }) @IsOptional() @Matches(DATE_RE) to?: string;
  @ApiPropertyOptional({ enum: EXPIRY_FILTERS, description: 'expired = منتهية، وsoon = قربت، وlater = التنبيه المبكر (بيشمل القريبة). المدد من الإعدادات، والأقرب انتهاءً الأول. all = كل اللي محتاج تجديد' }) @IsOptional() @IsIn(EXPIRY_FILTERS) expiry?: string;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 50, maximum: 200 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
}
export class FolderListQueryDto {
  @ApiProperty({ enum: FOLDER_KINDS }) @IsIn(FOLDER_KINDS) kind: string;
  @ApiPropertyOptional({ description: 'بحث بالاسم أو الكود' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
}
export class FolderParamDto {
  @ApiProperty({ example: 'supplier:s1' }) @Matches(FOLDER_RE) key: string;
}
export class TrashQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q?: string;
}

export class UpdateDocumentDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(200) title?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(60) docType?: string | null;
  @ApiPropertyOptional({ nullable: true, example: '2027-01-01' }) @ValidateIf((_, v) => v !== null && v !== undefined) @Matches(DATE_RE) issueDate?: string | null;
  @ApiPropertyOptional({ nullable: true, example: '2027-12-31' }) @ValidateIf((_, v) => v !== null && v !== undefined) @Matches(DATE_RE) expiryDate?: string | null;
}

export class DocumentCanDto {
  @ApiProperty({ description: 'بيانات المستند وإصدار أحدث' }) edit: boolean;
  @ApiProperty({ description: 'نقل للسلة واسترجاع' }) trash: boolean;
}
export class DocumentDto {
  @ApiProperty() id: string;
  @ApiProperty({ nullable: true, example: 'SUP-2027-000001' }) docNo: string | null;
  @ApiProperty({ enum: DOC_PREFIXES }) prefix: string;
  @ApiProperty() version: number;
  @ApiProperty() filename: string;
  @ApiProperty() kind: string;
  @ApiProperty() size: number;
  @ApiProperty({ nullable: true }) title: string | null;
  @ApiProperty({ nullable: true }) docType: string | null;
  @ApiProperty({ nullable: true }) issueDate: string | null;
  @ApiProperty({ nullable: true }) expiryDate: string | null;
  @ApiProperty({ nullable: true, enum: ['expired', 'soon', 'later'], description: 'منتهي، أو قرب، أو في مدة التنبيه المبكر (المدد من الإعدادات)' }) expiry: string | null;
  @ApiProperty({ nullable: true, description: 'أيام لحد الانتهاء (سالب = فات)' }) daysLeft: number | null;
  @ApiProperty({ description: 'تاريخ الإصدار، وإلا تاريخ الرفع' }) date: string;
  @ApiProperty() collection: string;
  @ApiProperty() recordId: string;
  @ApiProperty({ description: 'نوع السجل الأصلي بالعربي' }) source: string;
  @ApiProperty({ description: 'اسم السجل الأصلي' }) owner: string;
  @ApiProperty({ type: [String] }) projectIds: string[];
  @ApiProperty({ type: [String], example: ['supplier:s1', 'project:p1'] }) folders: string[];
  @ApiProperty({ description: 'مربوط بسجل محاسبي معتمد أو مرحَّل: ممنوع من السلة، وإصدار أحدث بس' }) protected: boolean;
  @ApiProperty({ type: DocumentCanDto }) can: DocumentCanDto;
  @ApiProperty() createdAt: string;
  @ApiProperty({ nullable: true }) deletedAt: string | null;
  @ApiProperty({ nullable: true }) deletedBy: string | null;
}
export class ExpirySectionDto {
  @ApiProperty({ description: 'معرّف القسم (نفس فلتر `section`). المستند ممكن يتعدّ في أكتر من قسم: رخصة السائق في الموارد البشرية وفي المعدات' }) id: string;
  @ApiProperty() expired: number;
  @ApiProperty() soon: number;
  @ApiProperty({ description: 'في مدة التنبيه المبكر (بيشمل القريبة)' }) later: number;
}
export class ExpirySummaryDto {
  @ApiProperty() today: string;
  @ApiProperty({ description: 'مدة القريبة من الإعدادات (يوم)' }) soonDays: number;
  @ApiProperty({ description: 'مدة التنبيه المبكر من الإعدادات (يوم)' }) laterDays: number;
  @ApiProperty() expired: number;
  @ApiProperty() soon: number;
  @ApiProperty({ description: 'في مدة التنبيه المبكر (بيشمل القريبة)' }) later: number;
  @ApiProperty({ type: [ExpirySectionDto] }) sections: ExpirySectionDto[];
}
export class DocumentListDto {
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
  @ApiProperty({ type: [String], description: 'أنواع المستندات الموجودة (لفلتر النوع)' }) docTypes: string[];
  @ApiProperty({ type: [DocumentDto] }) items: DocumentDto[];
}
export class DocumentTrashDto {
  @ApiProperty() total: number;
  @ApiProperty({ type: [DocumentDto] }) items: DocumentDto[];
}
export class DocumentVersionDto {
  @ApiProperty() id: string;
  @ApiProperty() version: number;
  @ApiProperty() filename: string;
  @ApiProperty() kind: string;
  @ApiProperty() size: number;
  @ApiProperty() createdAt: string;
  @ApiProperty({ nullable: true }) createdBy: string | null;
  @ApiProperty() current: boolean;
}

export class ArchiveSectionDto {
  @ApiProperty({ enum: SECTION_IDS }) id: string;
  @ApiProperty({ enum: DOC_PREFIXES }) prefix: string;
  @ApiProperty({ description: 'المستندات اللي المستخدم يقدر يفتحها في القسم' }) docs: number;
}
export class ArchiveOverviewDto {
  @ApiProperty({ type: [ArchiveSectionDto] }) sections: ArchiveSectionDto[];
  @ApiProperty() total: number;
  @ApiProperty() trash: number;
}
export class FolderDto {
  @ApiProperty({ example: 'supplier:s1' }) key: string;
  @ApiProperty() name: string;
  @ApiProperty() code: string;
  @ApiProperty() docs: number;
  @ApiProperty({ nullable: true, description: 'تاريخ آخر مستند' }) lastDate: string | null;
  @ApiProperty({ description: 'القسم (مجلدات الأفراد)، وفاضي = بدون قسم' }) group: string;
  @ApiProperty({ description: 'ملفات قديمة متسجّلة بالاسم بس من نسخة سطح المكتب' }) oldFiles: number;
}
export class HubBoardDto {
  @ApiProperty({ enum: ['warehouses', 'accounts'] }) hub: string;
  @ApiProperty({ example: 'tax' }) board: string;
}
export class HubFolderDto {
  @ApiProperty({ enum: ['warehouses', 'accounts'] }) hub: string;
  @ApiProperty() id: string;
}
export class OldFileDto {
  @ApiProperty() name: string;
  @ApiProperty({ description: 'نوع الورقة أو المستند اللي كانت عليه' }) source: string;
  @ApiProperty() date: string;
}
export class FolderListDto {
  @ApiProperty({ enum: FOLDER_KINDS }) kind: string;
  @ApiProperty({ type: [FolderDto] }) items: FolderDto[];
  @ApiProperty({ type: HubBoardDto, nullable: true, description: 'لوحة مجلدات يدوية والمستخدم يقدر ينشئ فيها (من archive-hub)' }) create: HubBoardDto | null;
}
export class FolderSubDto {
  @ApiProperty() id: string;
  @ApiProperty() label: string;
  @ApiProperty() docs: number;
}
export class FolderTargetDto {
  @ApiProperty() collection: string;
  @ApiProperty({ nullable: true, description: 'null = مجلد المخزن لسه متفعّلش (بيتفعّل من archive-hub بالـ autoKey)' }) recordId: string | null;
  @ApiProperty() label: string;
  @ApiProperty() sub: string;
  @ApiProperty({ nullable: true, example: 'loc:main' }) autoKey: string | null;
}
export class FolderDetailDto {
  @ApiProperty() key: string;
  @ApiProperty({ enum: FOLDER_KINDS }) kind: string;
  @ApiProperty() name: string;
  @ApiProperty() code: string;
  @ApiProperty() docs: number;
  @ApiProperty({ type: [FolderSubDto] }) subs: FolderSubDto[];
  @ApiProperty({ type: [FolderTargetDto], description: 'أماكن الرفع المتاحة لصلاحية المستخدم (فاضية = عرض بس)' }) targets: FolderTargetDto[];
  @ApiProperty({ type: [OldFileDto], description: 'أسامي الملفات القديمة من نسخة سطح المكتب (الملف نفسه على جهازها)' }) oldFiles: OldFileDto[];
  @ApiProperty({ type: HubFolderDto, nullable: true, description: 'مجلد يدوي والمستخدم يقدر يعيد تسميته أو ينقله للسلة (من archive-hub)' }) manage: HubFolderDto | null;
}
