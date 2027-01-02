import { InitLayer11763200000000 } from './1763200000000-InitLayer1';
import { RolesFk1763300000000 } from './1763300000000-RolesFk';
import { ChangesRealtime1763400000000 } from './1763400000000-ChangesRealtime';
import { AuditProtection1763500000000 } from './1763500000000-AuditProtection';
import { AttachmentsInDb1763600000000 } from './1763600000000-AttachmentsInDb';
import { TwoFactor1763700000000 } from './1763700000000-TwoFactor';
import { Foundation1763800000000 } from './1763800000000-Foundation';

/**
 * كل الـ migrations بالترتيب. ممنوع تعديل migration اتطبقت — أي تغيير = ملف جديد بـ timestamp أحدث
 * ويتضاف هنا (الاستيراد الصريح بدل glob عشان يشتغل نفس الشيء في ts-jest و dist).
 */
import { ApprovalPolicy1763900000000 } from './1763900000000-ApprovalPolicy';

import { Parties1764000000000 } from './1764000000000-Parties';

import { PartiesCutover1764100000000 } from './1764100000000-PartiesCutover';

import { TaxEngine1764200000000 } from './1764200000000-TaxEngine';

import { ContractualTerms1764300000000 } from './1764300000000-ContractualTerms';

import { StockGuard1764400000000 } from './1764400000000-StockGuard';

import { StockAdjustments1764500000000 } from './1764500000000-StockAdjustments';

import { WarehousesCutover1764600000000 } from './1764600000000-WarehousesCutover';

import { FinancialFormulas1764700000000 } from './1764700000000-FinancialFormulas';

import { SupplierInvoices1764800000000 } from './1764800000000-SupplierInvoices';

import { MoneySixDecimals1764900000000 } from './1764900000000-MoneySixDecimals';

import { SupplierPayments1765000000000 } from './1765000000000-SupplierPayments';

import { ProjectsCutover1765100000000 } from './1765100000000-ProjectsCutover';

import { WorkersCutover1765200000000 } from './1765200000000-WorkersCutover';
import { SupervisorsDriversCutover1765300000000 } from './1765300000000-SupervisorsDriversCutover';
import { EmployeesCutover1765400000000 } from './1765400000000-EmployeesCutover';
import { LeavesCutover1765500000000 } from './1765500000000-LeavesCutover';
import { AttendanceCutover1765600000000 } from './1765600000000-AttendanceCutover';
import { WorkerPaymentsCutover1765700000000 } from './1765700000000-WorkerPaymentsCutover';
import { EquipmentCutover1765800000000 } from './1765800000000-EquipmentCutover';
import { CostsCutover1765900000000 } from './1765900000000-CostsCutover';
import { FieldItems1766000000000 } from './1766000000000-FieldItems';
import { GlFoundation1766100000000 } from './1766100000000-GlFoundation';
import { GlJournals1766200000000 } from './1766200000000-GlJournals';
import { GlTreasuries1766300000000 } from './1766300000000-GlTreasuries';
import { GlPosting1766400000000 } from './1766400000000-GlPosting';
import { GlParties1766500000000 } from './1766500000000-GlParties';
import { GlOpening1766600000000 } from './1766600000000-GlOpening';
import { GlActivation1766800000000 } from './1766800000000-GlActivation';
import { ChangesCollectionSeq1766900000000 } from './1766900000000-ChangesCollectionSeq';
import { OpsRequestStats1767000000000 } from './1767000000000-OpsRequestStats';
import { ClientContracts1767100000000 } from './1767100000000-ClientContracts';
import { ClientQuantities1767200000000 } from './1767200000000-ClientQuantities';
import { BoqContractLink1767900000000 } from './1767900000000-BoqContractLink';
import { ClientCertificates1767300000000 } from './1767300000000-ClientCertificates';
import { ClientCollections1767400000000 } from './1767400000000-ClientCollections';
import { ClientGuarantees1767500000000 } from './1767500000000-ClientGuarantees';
import { ClientCrm1767600000000 } from './1767600000000-ClientCrm';
import { InventoryCosting1767700000000 } from './1767700000000-InventoryCosting';
import { PartyStatus1767800000000 } from './1767800000000-PartyStatus';

import { Subcontractors1768000000000 } from './1768000000000-Subcontractors';
import { SubcontractorPayments1768100000000 } from './1768100000000-SubcontractorPayments';
import { ClientCertificateDeductions1768200000000 } from './1768200000000-ClientCertificateDeductions';
import { ChequeSettlements1768300000000 } from './1768300000000-ChequeSettlements';
import { SupplyPrices1768400000000 } from './1768400000000-SupplyPrices';
import { SubcontractorPaymentProject1768500000000 } from './1768500000000-SubcontractorPaymentProject';
import { ChequeDetails1768600000000 } from './1768600000000-ChequeDetails';
import { ExpenseItems1768700000000 } from './1768700000000-ExpenseItems';
import { GeneralExpenses1768800000000 } from './1768800000000-GeneralExpenses';
import { GeneralExpensePrepaid1768900000000 } from './1768900000000-GeneralExpensePrepaid';
import { GeneralExpensePayments1769000000000 } from './1769000000000-GeneralExpensePayments';
import { GeneralExpenseSettings1769100000000 } from './1769100000000-GeneralExpenseSettings';
import { GeneralExpenseAllocations1769200000000 } from './1769200000000-GeneralExpenseAllocations';
import { GeneralExpenseExtras1769300000000 } from './1769300000000-GeneralExpenseExtras';
import { ChartCostsExpensesSplit1769400000000 } from './1769400000000-ChartCostsExpensesSplit';
import { ChartRevenueLiabilities1769500000000 } from './1769500000000-ChartRevenueLiabilities';
import { ChartSidesAndOtherExpenses1769600000000 } from './1769600000000-ChartSidesAndOtherExpenses';
import { ChartGeminiReview1769700000000 } from './1769700000000-ChartGeminiReview';
import { ChartReviewGaps1769800000000 } from './1769800000000-ChartReviewGaps';
import { LocationDeactivation1769900000000 } from './1769900000000-LocationDeactivation';
import { ExpenseEquipment1770000000000 } from './1770000000000-ExpenseEquipment';
import { TreasuryVouchers1770100000000 } from './1770100000000-TreasuryVouchers';
import { RevenueInvoicesBoq1770200000000 } from './1770200000000-RevenueInvoicesBoq';
import { CollectionTreasury1770300000000 } from './1770300000000-CollectionTreasury';
import { AutoPosting1770400000000 } from './1770400000000-AutoPosting';
import { OperatingCostCenters1770500000000 } from './1770500000000-OperatingCostCenters';
import { FixedAssetsGuarantees1770600000000 } from './1770600000000-FixedAssetsGuarantees';
import { AssetPayments1770700000000 } from './1770700000000-AssetPayments';
import { DocumentRegister1770800000000 } from './1770800000000-DocumentRegister';
import { DocumentTrash1770900000000 } from './1770900000000-DocumentTrash';
import { DocumentExpiry1771000000000 } from './1771000000000-DocumentExpiry';
import { ChequesFeesDifferences1771100000000 } from './1771100000000-ChequesFeesDifferences';
import { BankReconciliation1771200000000 } from './1771200000000-BankReconciliation';
import { SubcontractorRefunds1771300000000 } from './1771300000000-SubcontractorRefunds';
import { TemplateReviews1771400000000 } from './1771400000000-TemplateReviews';
export const MIGRATIONS: Function[] = [InitLayer11763200000000, RolesFk1763300000000, ChangesRealtime1763400000000, AuditProtection1763500000000, AttachmentsInDb1763600000000, TwoFactor1763700000000, Foundation1763800000000, ApprovalPolicy1763900000000, Parties1764000000000, PartiesCutover1764100000000, TaxEngine1764200000000, ContractualTerms1764300000000, StockGuard1764400000000, StockAdjustments1764500000000, WarehousesCutover1764600000000, FinancialFormulas1764700000000, SupplierInvoices1764800000000, MoneySixDecimals1764900000000, SupplierPayments1765000000000, ProjectsCutover1765100000000, WorkersCutover1765200000000, SupervisorsDriversCutover1765300000000, EmployeesCutover1765400000000, LeavesCutover1765500000000, AttendanceCutover1765600000000, WorkerPaymentsCutover1765700000000, EquipmentCutover1765800000000, CostsCutover1765900000000, FieldItems1766000000000, GlFoundation1766100000000, GlJournals1766200000000, GlTreasuries1766300000000, GlPosting1766400000000, GlParties1766500000000, GlOpening1766600000000, GlActivation1766800000000, ChangesCollectionSeq1766900000000, OpsRequestStats1767000000000, ClientContracts1767100000000, ClientQuantities1767200000000, ClientCertificates1767300000000, ClientCollections1767400000000, ClientGuarantees1767500000000, ClientCrm1767600000000, InventoryCosting1767700000000, PartyStatus1767800000000, BoqContractLink1767900000000, Subcontractors1768000000000, SubcontractorPayments1768100000000, ClientCertificateDeductions1768200000000, ChequeSettlements1768300000000, SupplyPrices1768400000000, SubcontractorPaymentProject1768500000000, ChequeDetails1768600000000, ExpenseItems1768700000000, GeneralExpenses1768800000000, GeneralExpensePrepaid1768900000000, GeneralExpensePayments1769000000000, GeneralExpenseSettings1769100000000, GeneralExpenseAllocations1769200000000, GeneralExpenseExtras1769300000000, ChartCostsExpensesSplit1769400000000, ChartRevenueLiabilities1769500000000, ChartSidesAndOtherExpenses1769600000000, ChartGeminiReview1769700000000, ChartReviewGaps1769800000000, LocationDeactivation1769900000000, ExpenseEquipment1770000000000, TreasuryVouchers1770100000000, RevenueInvoicesBoq1770200000000, CollectionTreasury1770300000000, AutoPosting1770400000000, OperatingCostCenters1770500000000, FixedAssetsGuarantees1770600000000, AssetPayments1770700000000, DocumentRegister1770800000000, DocumentTrash1770900000000, DocumentExpiry1771000000000, ChequesFeesDifferences1771100000000, BankReconciliation1771200000000, SubcontractorRefunds1771300000000, TemplateReviews1771400000000];
