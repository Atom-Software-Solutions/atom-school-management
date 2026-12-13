import { LEAVE_REASON_LABELS, type LeaveReason, standingOf } from './student-standing';
import { IN_CLASS_THAT_YEAR } from '../academics/enrollment-scope';
import { assertActingSchool } from '../common/request-context';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as XLSX from 'xlsx';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { PrismaService } from '../prisma/prisma.service';

// File validation constants
const MAX_FILE_SIZE = parseInt(process.env.MAX_IMPORT_FILE_SIZE || '5242880'); // 5MB default
const ALLOWED_MIME_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
];
const ALLOWED_EXTENSIONS = ['.xlsx'];

// File validation helper
interface FileValidationResult {
  valid: boolean;
  error?: string;
}

function validateFileSize(buffer: Buffer): FileValidationResult {
  if (!buffer || buffer.length === 0) {
    return { valid: false, error: 'No file uploaded' };
  }
  if (buffer.length > MAX_FILE_SIZE) {
    const maxSizeMB = Math.round(MAX_FILE_SIZE / 1024 / 1024);
    return {
      valid: false,
      error: `File size exceeds maximum of ${maxSizeMB}MB`,
    };
  }
  return { valid: true };
}

function validateFileType(
  mimeType: string | undefined,
  originalName: string | undefined,
): FileValidationResult {
  if (!originalName) {
    return { valid: false, error: 'File name is required' };
  }
  const extension = originalName
    .toLowerCase()
    .substring(originalName.lastIndexOf('.'));
  if (!ALLOWED_EXTENSIONS.includes(extension)) {
    return {
      valid: false,
      error: `Invalid file extension. Only .xlsx files are allowed`,
    };
  }
  if (mimeType && !ALLOWED_MIME_TYPES.includes(mimeType)) {
    return { valid: false, error: `Invalid file type. Must be Excel (.xlsx)` };
  }
  return { valid: true };
}

// Parse DD-MM-YYYY date format
function parseDateDDMMYYYY(dateStr: string): Date | null {
  const match = dateStr.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) return null;
  const [, day, month, year] = match;
  const d = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
  if (isNaN(d.getTime())) return null;
  // Validate that input matches parsed date (prevent invalid dates like 31-02-2020)
  if (
    d.getDate() !== parseInt(day) ||
    d.getMonth() !== parseInt(month) - 1 ||
    d.getFullYear() !== parseInt(year)
  ) {
    return null;
  }
  return d;
}

@Injectable()
export class StudentsService {
  constructor(private readonly prisma: PrismaService) { }
  async verifyAdminOfSchool(schoolId: string, userId: string) {
    await this.assertIsAdminOfSchool(schoolId, userId);
  }

  private nextCode(prefix: string, seq: number, minDigits = 3) {
    const digits = Math.max(minDigits, String(seq).length);
    return `${prefix}${String(seq).padStart(digits, '0')}`;
  }

  private async generateNextStudentNo(schoolId: string): Promise<string> {
    const students = await this.prisma.student.findMany({
      where: { school_id: schoolId },
      select: { student_no: true },
    });
    let max = 0;
    for (const s of students) {
      const m = /^STU(\d+)$/.exec((s.student_no || '').trim());
      if (m) max = Math.max(max, Number(m[1]));
    }
    return this.nextCode('STU', max + 1, 3);
  }

  private async generateNextRegNo(schoolId: string): Promise<string> {
    const students = await this.prisma.student.findMany({
      where: { school_id: schoolId, reg_no: { not: null } },
      select: { reg_no: true },
    });
    let max = 0;
    for (const s of students) {
      const m = /^REG(\d+)$/.exec((s.reg_no || '').trim());
      if (m) max = Math.max(max, Number(m[1]));
    }
    return this.nextCode('REG', max + 1, 3);
  }

  private normalizeGender(g?: string | null): string | undefined {
    if (g === undefined || g === null) return undefined;
    const raw = String(g).trim();
    if (raw === '') return undefined;
    const t = raw.toUpperCase();
    if (t === 'M' || t === 'MALE') return 'Male';
    if (t === 'F' || t === 'FEMALE') return 'Female';
    throw new BadRequestException("gender must be 'M' or 'F'");
  }

  private async assertIsAdminOfSchool(schoolId: string, userId: string) {
    assertActingSchool(schoolId);
    const rel = await this.prisma.schoolAdmin.findUnique({
      where: { school_id_user_id: { school_id: schoolId, user_id: userId } },
    });
    if (!rel) {
      throw new ForbiddenException('Insufficient permissions for this school');
    }
  }

  async listBySchool(schoolId: string, adminUserId: string) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    return this.prisma.student.findMany({
      where: { school_id: schoolId, deleted_at: null },
      orderBy: { created_at: 'desc' },
    });
  }

  /** Every student with where they stand now (in a class / not enrolled / completed / left). */
  async directory(schoolId: string, adminUserId: string, now = new Date()) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    const students = await this.prisma.student.findMany({
      where: { school_id: schoolId, deleted_at: null },
      orderBy: { created_at: 'desc' },
      include: {
        enrollments: {
          where: { deleted_at: null },
          select: {
            status: true,
            start_date: true,
            end_date: true,
            classroom_definition: { select: { name: true } },
            academic_year: { select: { name: true, start_date: true, end_date: true } },
          },
        },
      },
    });
    return students.map(({ enrollments, ...student }) => ({ ...student, placement: standingOf(enrollments, now) }));
  }

  /**
   * The student left the school (transfer, drop-out, expulsion). Their current placement ends as
   * withdrawn on that date (they drop off current class lists and new invoices); any placement in a
   * later year that hasn't started is removed, since they'll never attend it. History is kept.
   */
  async markAsLeft(
    studentId: string,
    adminUserId: string,
    schoolId: string,
    params: { date: Date; reason: LeaveReason; note?: string },
  ) {
    const student = await this.findOwned(studentId, adminUserId);
    if (student.school_id !== schoolId) throw new ForbiddenException('Student not accessible');
    if (Number.isNaN(params.date.getTime())) throw new BadRequestException('Choose a valid date');
    const open = await this.prisma.studentEnrollment.findMany({
      where: { student_id: student.id, status: 'active', end_date: null, deleted_at: null },
      include: { classroom_definition: true, academic_year: true },
      orderBy: { start_date: 'asc' },
    });
    if (!open.length) throw new BadRequestException(`${student.first_name} isn't in a class at the moment.`);
    let attending = open.filter((e) => e.start_date <= params.date);
    let notStarted = open.filter((e) => e.start_date > params.date);
    // Leaving before their next class starts (e.g. promoted for next year, transfers in the holidays):
    // that class is closed as "left" from its start, so the record of where they were going is kept
    const beforeStart = !attending.length;
    if (beforeStart) {
      attending = [notStarted[0]];
      notStarted = notStarted.slice(1);
    }
    const label = LEAVE_REASON_LABELS[params.reason];
    const reasonText = params.note?.trim() ? `${label}: ${params.note.trim()}` : label;
    const note = beforeStart ? `${reasonText} (before starting ${attending[0].classroom_definition.name})` : reasonText;
    await this.prisma.$transaction(async (tx) => {
      for (const e of attending) {
        const end = beforeStart ? e.start_date : params.date;
        await tx.studentEnrollment.update({ where: { id: e.id }, data: { status: 'withdrawn', end_date: end, reason: note } });
        await tx.placementEvent.create({
          data: {
            school_id: schoolId, student_id: student.id, action: 'LEAVE',
            from_enrollment_id: e.id, from_class: e.classroom_definition.name, from_year: e.academic_year.name,
            effective_date: params.date, note, actor_id: adminUserId,
          },
        });
      }
      if (notStarted.length) await tx.studentEnrollment.deleteMany({ where: { id: { in: notStarted.map((e) => e.id) } } });
      await tx.student.update({ where: { id: student.id }, data: { status: 'inactive' } });
    });
    return { left: true, endedPlacements: attending.length, removedFuturePlacements: notStarted.length };
  }

  async listUnenrolledStudents(schoolId: string, adminUserId: string) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    // Get students who have no enrollment records (or only deleted enrollments)
    return this.prisma.student.findMany({
      where: {
        school_id: schoolId,
        deleted_at: null,
        enrollments: {
          none: {
            deleted_at: null,
          },
        },
      },
      orderBy: { created_at: 'desc' },
    });
  }

  async create(
    schoolId: string,
    adminUserId: string,
    data: {
      firstName: string;
      lastName: string;
      email?: string;
      phone?: string;
      gender?: string;
      status?: string;
      dateOfBirth: Date;
      religion?: string;
      address?: string;
      avatarUrl?: string;
    },
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    // Autogenerate studentNo/regNo with retry on unique constraints (concurrent requests)
    let attempt = 0;
    const maxAttempts = 5;
    while (attempt < maxAttempts) {
      attempt += 1;
      const studentNo = await this.generateNextStudentNo(schoolId);
      const regNo = await this.generateNextRegNo(schoolId);
      try {
        return await this.prisma.student.create({
          data: {
            school_id: schoolId,
            student_no: studentNo,
            reg_no: regNo,
            first_name: data.firstName,
            last_name: data.lastName,
            email: data.email,
            phone: data.phone,
            gender: this.normalizeGender(data.gender),
            status: data.status,
            date_of_birth: data.dateOfBirth,
            religion: data.religion,
            address: data.address,
            avatar_url: data.avatarUrl,
          },
        });
      } catch (e: any) {
        if (e?.code === 'P2002' && Array.isArray(e?.meta?.target)) {
          const target = e.meta.target as string[];
          if (target.includes('student_no') || target.includes('reg_no')) {
            // collision - retry with next sequence
            continue;
          }
          if (target.includes('email')) {
            throw new BadRequestException(
              'A student with this email already exists',
            );
          }
          if (target.includes('phone')) {
            throw new BadRequestException(
              'A student with this phone already exists',
            );
          }
        }
        throw e;
      }
    }
    throw new BadRequestException(
      'Failed to generate unique student identifiers. Please retry.',
    );
  }

  private async findOwned(studentId: string, adminUserId: string) {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
    });
    if (!student || student.deleted_at) {
      throw new NotFoundException('Student not found');
    }
    await this.assertIsAdminOfSchool(student.school_id, adminUserId);
    return student;
  }

  async getOne(studentId: string, adminUserId: string) {
    return this.findOwned(studentId, adminUserId);
  }

  async update(
    studentId: string,
    adminUserId: string,
    data: {
      firstName?: string;
      lastName?: string;
      email?: string;
      phone?: string;
      gender?: string | null;
      status?: string | null;
      dateOfBirth?: string | null;
      religion?: string;
      address?: string;
      avatarUrl?: string | null;
    },
  ) {
    const student = await this.findOwned(studentId, adminUserId);
    const updateData: any = {};
    // Blank optional fields mean "none" (email and phone are unique, so "" would clash)
    const orNull = (v?: string | null) => (v === null || v === undefined || v.trim() === '' ? null : v.trim());
    if (data.firstName !== undefined) updateData.first_name = data.firstName.trim();
    if (data.lastName !== undefined) updateData.last_name = data.lastName.trim();
    if (data.email !== undefined) updateData.email = orNull(data.email);
    if (data.phone !== undefined) updateData.phone = orNull(data.phone);
    if (data.gender !== undefined) {
      const raw = (data.gender ?? '').toString();
      if (raw.trim() === '') updateData.gender = null;
      else updateData.gender = this.normalizeGender(raw);
    }
    if (data.status !== undefined) updateData.status = data.status;
    if (data.religion !== undefined) updateData.religion = orNull(data.religion);
    if (data.address !== undefined) updateData.address = orNull(data.address);
    if (data.avatarUrl !== undefined) updateData.avatar_url = data.avatarUrl || null;
    if (data.dateOfBirth !== undefined) {
      // Sent as DD-MM-YYYY (new Date would read it month-first); every student needs one
      const raw = (data.dateOfBirth ?? '').toString().trim();
      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(raw);
      const dob = m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])) : raw ? new Date(raw) : null;
      if (!dob || Number.isNaN(dob.getTime())) throw new BadRequestException('Enter a valid date of birth');
      updateData.date_of_birth = dob;
    }
    try {
      return await this.prisma.student.update({
        where: { id: student.id },
        data: updateData,
      });
    } catch (e: any) {
      if (e?.code === 'P2002' && Array.isArray(e?.meta?.target)) {
        const target = e.meta.target as string[];
        if (target.includes('email')) {
          throw new BadRequestException(
            'A student with this email already exists',
          );
        }
        if (target.includes('phone')) {
          throw new BadRequestException(
            'A student with this phone already exists',
          );
        }
      }
      throw e;
    }
  }

  async updateIdentifiers(
    studentId: string,
    adminUserId: string,
    data: { studentNo?: string; regNo?: string },
  ) {
    const student = await this.findOwned(studentId, adminUserId);
    const updateData: any = {};
    if (data.studentNo !== undefined) updateData.student_no = data.studentNo;
    if (data.regNo !== undefined) updateData.reg_no = data.regNo;
    if (Object.keys(updateData).length === 0) {
      throw new BadRequestException('Provide studentNo and/or regNo');
    }
    try {
      return await this.prisma.student.update({
        where: { id: student.id },
        data: updateData,
      });
    } catch (e: any) {
      if (e?.code === 'P2002' && Array.isArray(e?.meta?.target)) {
        const target = e.meta.target as string[];
        if (target.includes('student_no')) {
          throw new BadRequestException(
            'A student with this studentNo already exists in this school',
          );
        }
        if (target.includes('reg_no')) {
          throw new BadRequestException(
            'A student with this regNo already exists in this school',
          );
        }
      }
      throw e;
    }
  }

  async remove(studentId: string, adminUserId: string) {
    const student = await this.findOwned(studentId, adminUserId);
    await this.prisma.student.update({
      where: { id: student.id },
      data: { is_active: false, deleted_at: new Date() },
    });
    return { message: 'Student archived successfully' };
  }

  async listInvoices(studentId: string, adminUserId: string) {
    const student = await this.findOwned(studentId, adminUserId);
    return this.prisma.invoice.findMany({
      where: { school_id: student.school_id, student_id: studentId, status: { not: 'DRAFT' } },
      orderBy: { issue_date: 'desc' },
      select: {
        id: true, invoice_number: true, status: true, issue_date: true, due_date: true,
        total_amount: true, amount_paid: true, currency: true,
        academic_year: { select: { name: true } },
        term_template_item: { select: { name: true } },
      },
    });
  }

  async listPayments(studentId: string, adminUserId: string) {
    const student = await this.findOwned(studentId, adminUserId);
    return this.prisma.payment.findMany({
      where: { school_id: student.school_id, student_id: studentId },
      orderBy: { received_at: 'desc' },
      select: {
        id: true, receipt_number: true, reference: true, amount: true, currency: true, status: true,
        payment_method: true, received_at: true, reversed_at: true,
        invoice: { select: { id: true, invoice_number: true } },
      },
    });
  }

  generateImportTemplate(): Buffer {
    const worksheet = XLSX.utils.aoa_to_sheet([
      [
        'First Name',
        'Last Name',
        'Email',
        'Phone',
        'Gender (M/F)',
        'Date Of Birth (DD-MM-YYYY)',
        'Religion',
        'Address',
      ],
    ]);
    // Freeze header row
    (worksheet as any)['!freeze'] = { xSplit: 0, ySplit: 1 };
    // Make header row read-only and data rows editable
    const cols = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

    // Mark header row cells as locked (read-only)
    for (let c = 0; c < cols.length; c += 1) {
      const ref = `${cols[c]}1`;
      if ((worksheet as any)[ref]) {
        (worksheet as any)[ref].s = { protection: { locked: true } } as any;
      }
    }

    // Mark data rows as unlocked (editable)
    const maxRows = 1000; // editable rows to guide users
    for (let r = 2; r <= maxRows + 1; r += 1) {
      for (let c = 0; c < cols.length; c += 1) {
        const ref = `${cols[c]}${r}`;
        (worksheet as any)[ref] = (worksheet as any)[ref] || { v: '', t: 's' };
        (worksheet as any)[ref].s = { protection: { locked: false } } as any;
      }
    }
    (worksheet as any)['!ref'] = `A1:H${maxRows + 1}`;
    (worksheet as any)['!protect'] = {
      password: 'upload',
      selectLockedCells: true,
      selectUnlockedCells: true,
    } as any;
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Students');
    return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  }

  generateCsvTemplate(): string {
    return 'firstName,lastName,email,phone,gender (M/F),dateOfBirth,religion,address,className\n';
  }

  private parseCsv(buffer: Buffer): Array<{
    firstName: string;
    lastName: string;
    email?: string;
    phone?: string;
    gender?: string;
    status?: string;
    dateOfBirth?: string;
    religion?: string;
    address?: string;
  }> {
    const text = buffer.toString('utf-8');
    const lines = text.split('\n').filter((line) => line.trim() !== '');
    if (lines.length === 0) return [];

    // Parse header
    const header = lines[0].split(',').map((h) => h.trim());
    const headerMap: Record<string, number> = {};
    header.forEach((h, idx) => {
      headerMap[h.toLowerCase()] = idx;
    });

    // Parse data rows
    const rows: Array<{
      firstName: string;
      lastName: string;
      email?: string;
      phone?: string;
      gender?: string;
      status?: string;
      dateOfBirth?: string;
      religion?: string;
      address?: string;
    }> = [];
    for (let i = 1; i < lines.length; i++) {
      const values = this.parseCsvLine(lines[i]);
      const row: any = {};
      const genderIdx =
        headerMap['gender'] !== undefined
          ? headerMap['gender']
          : headerMap['gender (m/f)'];
      if (headerMap['firstname'] !== undefined)
        row.firstName = (values[headerMap['firstname']] || '').trim();
      if (headerMap['lastname'] !== undefined)
        row.lastName = (values[headerMap['lastname']] || '').trim();
      if (headerMap['email'] !== undefined)
        row.email = (values[headerMap['email']] || '').trim() || undefined;
      if (headerMap['phone'] !== undefined)
        row.phone = (values[headerMap['phone']] || '').trim() || undefined;
      if (genderIdx !== undefined)
        row.gender = (values[genderIdx] || '').trim() || undefined;
      if (headerMap['status'] !== undefined)
        row.status = (values[headerMap['status']] || '').trim() || undefined;
      if (headerMap['dateofbirth'] !== undefined)
        row.dateOfBirth =
          (values[headerMap['dateofbirth']] || '').trim() || undefined;
      if (headerMap['religion'] !== undefined)
        row.religion =
          (values[headerMap['religion']] || '').trim() || undefined;
      if (headerMap['address'] !== undefined)
        row.address = (values[headerMap['address']] || '').trim() || undefined;
      rows.push(row);
    }
    return rows;
  }

  private parseCsvLine(line: string): string[] {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++; // Skip next quote
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === ',' && !inQuotes) {
        result.push(current);
        current = '';
      } else {
        current += char;
      }
    }
    result.push(current);
    return result;
  }

  private parseWorkbook(buffer: Buffer): Array<{
    firstName: string;
    lastName: string;
    email?: string;
    phone?: string;
    gender?: string;
    status?: string;
    dateOfBirth?: string;
    religion?: string;
    address?: string;
  }> {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    const sheetName = wb.SheetNames[0];
    const ws = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(ws, {
      defval: '',
      raw: true,
    });
    return rows.map((r: any) => {
      const firstName = String(
        r['First Name'] || r.firstName || r['firstName'] || '',
      ).trim();
      const lastName = String(
        r['Last Name'] || r.lastName || r['lastName'] || '',
      ).trim();
      const email =
        String(r['Email'] || r.email || r['email'] || '').trim() || undefined;
      const phone =
        String(r['Phone'] || r.phone || r['phone'] || '').trim() || undefined;
      const rawGender = String(
        r['Gender (M/F)'] || r['Gender'] || r.gender || r['gender'] || '',
      ).trim();
      const gender = rawGender ? rawGender.charAt(0).toUpperCase() : undefined;
      const status =
        String(r['Status'] || r.status || r['status'] || '').trim() ||
        undefined;
      const religion =
        String(r['Religion'] || r.religion || r['religion'] || '').trim() ||
        undefined;
      const address =
        String(r['Address'] || r.address || r['address'] || '').trim() ||
        undefined;

      // Normalize Excel date serials, Date objects, or strings into DD-MM-YYYY
      const dateCell =
        r['Date Of Birth (DD-MM-YYYY)'] || r.dateOfBirth || r['dateOfBirth'];
      let dateOfBirth: string | undefined = undefined;
      if (dateCell !== undefined && dateCell !== null && dateCell !== '') {
        if (typeof dateCell === 'number') {
          try {
            const parsed = (XLSX as any).SSF.parse_date_code(dateCell);
            if (parsed && parsed.y) {
              const dd = String(parsed.d).padStart(2, '0');
              const mm = String(parsed.m).padStart(2, '0');
              const yyyy = parsed.y;
              dateOfBirth = `${dd}-${mm}-${yyyy}`;
            } else {
              dateOfBirth = String(dateCell).trim();
            }
          } catch (e) {
            dateOfBirth = String(dateCell).trim();
          }
        } else if (dateCell instanceof Date) {
          const dd = String(dateCell.getDate()).padStart(2, '0');
          const mm = String(dateCell.getMonth() + 1).padStart(2, '0');
          const yyyy = dateCell.getFullYear();
          dateOfBirth = `${dd}-${mm}-${yyyy}`;
        } else {
          dateOfBirth = String(dateCell).trim();
        }
      }

      return {
        firstName,
        lastName,
        email,
        phone,
        gender,
        status,
        dateOfBirth: dateOfBirth || undefined,
        religion,
        address,
      };
    });
  }

  async validateImportFile(
    schoolId: string,
    adminUserId: string,
    buffer: Buffer,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    if (!buffer || buffer.length === 0) {
      return { valid: false, errors: ['No file uploaded'], total: 0 };
    }
    let rows: any[];
    try {
      rows = this.parseWorkbook(buffer);
    } catch (e: any) {
      return {
        valid: false,
        errors: [`File parsing error: ${e?.message || 'Failed to parse file'}`],
        total: 0,
      };
    }
    const errors: string[] = [];
    const existing = await this.prisma.student.findMany({
      where: { school_id: schoolId },
      select: {
        email: true,
        phone: true,
        first_name: true,
        last_name: true,
        date_of_birth: true,
      },
    });
    const existingEmails = new Set<string>(
      existing.map((e) => (e.email || '').toLowerCase()).filter((v) => v),
    );
    const existingPhones = new Set<string>(
      existing.map((e) => e.phone!).filter(Boolean),
    );
    const existingNames = new Set<string>(
      existing
        .map(
          (e) =>
            `${e.first_name}|${e.last_name}|${e.date_of_birth?.toISOString().split('T')[0]}`,
        )
        .filter((v) => v !== '||'),
    );

    // Track duplicates inside the file
    const fileEmails = new Set<string>();
    const filePhones = new Set<string>();
    const fileNames = new Set<string>();

    rows.forEach((row, idx) => {
      const line = idx + 2; // +1 header, +1 1-based
      if (!row.firstName) errors.push(`Row ${line}: firstName is required`);
      if (!row.lastName) errors.push(`Row ${line}: lastName is required`);
      if (!row.dateOfBirth) {
        errors.push(`Row ${line}: dateOfBirth is required`);
      } else {
        const dob = parseDateDDMMYYYY(row.dateOfBirth);
        if (!dob) {
          errors.push(`Row ${line}: dateOfBirth must be in DD-MM-YYYY format`);
        }
      }
      if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email))
        errors.push(`Row ${line}: email is invalid`);
      if (row.phone && !/^\+?\d{10,}$/.test(row.phone))
        errors.push(
          `Row ${line}: phone must be at least 10 digits, optionally prefixed with +`,
        );
      if (row.gender && !/^[MF]$/i.test(row.gender))
        errors.push(`Row ${line}: gender must be 'M' or 'F'`);

      // Check firstName+lastName+dateOfBirth uniqueness
      const dob = row.dateOfBirth ? parseDateDDMMYYYY(row.dateOfBirth) : null;
      if (row.firstName && row.lastName && dob) {
        const nameKey = `${row.firstName}|${row.lastName}|${dob.toISOString().split('T')[0]}`;
        if (fileNames.has(nameKey))
          errors.push(
            `Row ${line}: duplicate firstName+lastName+dateOfBirth in file`,
          );
        else fileNames.add(nameKey);
        if (existingNames.has(nameKey))
          errors.push(
            `Row ${line}: firstName+lastName+dateOfBirth already exists`,
          );
      }

      if (row.email) {
        const ekey = row.email.toLowerCase();
        if (fileEmails.has(ekey))
          errors.push(`Row ${line}: duplicate email in file`);
        else fileEmails.add(ekey);
        if (existingEmails.has(ekey))
          errors.push(`Row ${line}: email already exists`);
      }
      if (row.phone) {
        if (filePhones.has(row.phone))
          errors.push(`Row ${line}: duplicate phone in file`);
        else filePhones.add(row.phone);
        if (existingPhones.has(row.phone))
          errors.push(`Row ${line}: phone already exists for this school`);
      }
    });
    return {
      valid: errors.length === 0,
      errors: errors.map(e => ({ field: null, message: e })),
      total: rows.length,
      processed: rows.length,
      failed: errors.length > 0 ? rows.length : 0,
    };
  }

  async importStudents(schoolId: string, adminUserId: string, buffer: Buffer) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    if (!buffer || buffer.length === 0) {
      return { imported: 0, failed: 0, errors: ['No file uploaded'], total: 0 };
    }
    let rows;
    try {
      rows = this.parseWorkbook(buffer);
    } catch (e: any) {
      return {
        imported: 0,
        failed: 0,
        errors: [`File parsing error: ${e?.message || 'Failed to parse file'}`],
        total: 0,
      };
    }
    const errors: string[] = [];
    let imported = 0;
    const importedIds: string[] = [];
    // Load existing values for school-wide uniqueness, and update as we import
    const existing = await this.prisma.student.findMany({
      where: { school_id: schoolId },
      select: {
        email: true,
        phone: true,
        first_name: true,
        last_name: true,
        date_of_birth: true,
      },
    });
    const emails = new Set<string>(
      existing.map((e) => (e.email || '').toLowerCase()).filter((v) => v),
    );
    const phones = new Set<string>(
      existing.map((e) => e.phone!).filter(Boolean),
    );
    const names = new Set<string>(
      existing
        .map(
          (e) =>
            `${e.first_name}|${e.last_name}|${e.date_of_birth?.toISOString().split('T')[0]}`,
        )
        .filter((v) => v !== '||'),
    );

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const line = i + 2;
      if (!row.firstName || !row.lastName) {
        errors.push(`Row ${line}: firstName and lastName are required`);
        continue;
      }
      if (!row.dateOfBirth) {
        errors.push(`Row ${line}: dateOfBirth is required`);
        continue;
      }
      const dateOfBirth = parseDateDDMMYYYY(row.dateOfBirth);
      if (!dateOfBirth) {
        errors.push(`Row ${line}: dateOfBirth must be in DD-MM-YYYY format`);
        continue;
      }
      if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) {
        errors.push(`Row ${line}: email is invalid`);
        continue;
      }
      if (row.phone && !/^\+?\d{10,}$/.test(row.phone)) {
        errors.push(
          `Row ${line}: phone must be at least 10 digits, optionally prefixed with +`,
        );
        continue;
      }

      // Check firstName+lastName+dateOfBirth uniqueness
      const nameKey = `${row.firstName}|${row.lastName}|${dateOfBirth.toISOString().split('T')[0]}`;
      if (names.has(nameKey)) {
        errors.push(
          `Row ${line}: firstName+lastName+dateOfBirth already exists`,
        );
        continue;
      }

      // Uniqueness against already-imported and existing DB records for this school
      if (row.email && emails.has(row.email.toLowerCase())) {
        errors.push(`Row ${line}: email already exists`);
        continue;
      }
      if (row.phone && phones.has(row.phone)) {
        errors.push(`Row ${line}: phone already exists`);
        continue;
      }
      try {
        // Auto-generate studentNo and regNo
        let studentNo = await this.generateNextStudentNo(schoolId);
        let regNo = await this.generateNextRegNo(schoolId);

        // Retry on unique constraint violations for studentNo/regNo
        let attempt = 0;
        const maxAttempts = 5;
        let student;
        while (attempt < maxAttempts) {
          attempt += 1;
          try {
            student = await this.prisma.student.create({
              data: {
                school_id: schoolId,
                student_no: studentNo,
                reg_no: regNo,
                first_name: row.firstName,
                last_name: row.lastName,
                email: row.email,
                phone: row.phone,
                gender: row.gender
                  ? row.gender.toUpperCase() === 'M'
                    ? 'Male'
                    : 'Female'
                  : undefined,
                status: 'active',
                date_of_birth: dateOfBirth,
                religion: row.religion,
                address: row.address,
              },
            });
            break; // Success, exit retry loop
          } catch (e: any) {
            if (e?.code === 'P2002' && Array.isArray(e?.meta?.target)) {
              const target = e.meta.target as string[];
              if (target.includes('student_no') || target.includes('reg_no')) {
                // Regenerate and retry
                studentNo = await this.generateNextStudentNo(schoolId);
                regNo = await this.generateNextRegNo(schoolId);
                if (attempt < maxAttempts) {
                  continue;
                }
                // Max attempts reached
                break;
              }
              if (target.includes('email')) {
                errors.push(`Row ${line}: email already exists`);
                break;
              }
              if (target.includes('phone')) {
                errors.push(`Row ${line}: phone already exists`);
                break;
              }
              if (
                ['first_name', 'last_name', 'date_of_birth'].every((k) =>
                  target.includes(k),
                )
              ) {
                errors.push(
                  `Row ${line}: firstName+lastName+dateOfBirth already exists`,
                );
                break;
              }
            }
            throw e;
          }
        }

        if (!student) {
          errors.push(`Row ${line}: Failed to create student`);
          continue;
        }

        imported += 1;
        importedIds.push(student.id);
        // Update sets so subsequent rows are checked against new inserts
        if (row.email) emails.add(row.email.toLowerCase());
        if (row.phone) phones.add(row.phone);
        names.add(nameKey);
      } catch (e: any) {
        if (e?.code === 'P2002' && Array.isArray(e?.meta?.target)) {
          const target = e.meta.target as string[];
          if (target.includes('student_no')) {
            errors.push(`Row ${line}: duplicate studentNo`);
          } else if (target.includes('reg_no')) {
            errors.push(`Row ${line}: duplicate regNo`);
          } else if (target.includes('email')) {
            errors.push(`Row ${line}: duplicate email`);
          } else if (target.includes('phone')) {
            errors.push(`Row ${line}: duplicate phone`);
          } else {
            errors.push(`Row ${line}: unique constraint violation`);
          }
        } else {
          errors.push(`Row ${line}: ${e?.message || 'failed to insert'}`);
        }
      }
    }
    return {
      imported,
      /** The new students, so the app can offer to enroll them straight away */
      importedIds,
      failed: rows.length - imported,
      errors,
      total: rows.length,
      processed: rows.length,
    };
  }

  async promoteStudent(
    studentId: string,
    adminUserId: string,
    schoolId: string,
    params: {
      fromEnrollmentId: string;
      toYearId: string;
      toDefinitionId: string;
      actionDate?: Date;
      narration?: string;
    },
  ) {
    const student = await this.findOwned(studentId, adminUserId);
    if (student.school_id !== schoolId)
      throw new ForbiddenException('Student not accessible');
    const actionDate = params.actionDate ?? new Date();
    return this.prisma.$transaction(async (tx) => {
      const from = await (tx as any).studentEnrollment.findUnique({
        where: { id: params.fromEnrollmentId },
        include: { academic_year: true, classroom_definition: true },
      });
      if (!from || from.student_id !== student.id)
        throw new BadRequestException('Invalid fromEnrollmentId');
      if (from.end_date)
        throw new BadRequestException('Enrollment already closed');

      const toYear = await (tx as any).academicYear.findUnique({
        where: { id: params.toYearId },
      });
      if (!toYear || toYear.school_id !== schoolId)
        throw new ForbiddenException('Target academic year not accessible');

      const toDefinition = await (tx as any).classroomDefinition.findUnique({
        where: { id: params.toDefinitionId },
      });
      if (!toDefinition || toDefinition.school_id !== schoolId)
        throw new ForbiddenException(
          'Target classroom definition not accessible',
        );

      // Ensure next-year (by date)
      if (!(toYear.start_date > from.academic_year.start_date)) {
        throw new BadRequestException(
          'Target academic year must be in a later year',
        );
      }
      // Disallow same classroom definition in later year
      if (params.toDefinitionId === from.classroom_definition_id) {
        throw new BadRequestException(
          'Cannot promote to the same classroom definition',
        );
      }
      // Ensure no active enrollment in target year
      const overlap = await (tx as any).studentEnrollment.findFirst({
        where: {
          student_id: student.id,
          academic_year_id: params.toYearId,
          end_date: null,
        },
      });
      if (overlap)
        throw new BadRequestException(
          'Student already has an active enrollment in target academic year',
        );
      if (from.start_date && actionDate < from.start_date) {
        throw new BadRequestException(
          'Promotion date cannot precede enrollment startDate',
        );
      }
      if (toYear.start_date && actionDate < toYear.start_date) {
        throw new BadRequestException(
          'Promotion date must be within target academic year',
        );
      }
      if (toYear.end_date && actionDate > toYear.end_date) {
        throw new BadRequestException(
          'Promotion date must be within target academic year',
        );
      }
      const closed = await (tx as any).studentEnrollment.update({
        where: { id: from.id },
        data: { end_date: actionDate, status: 'promoted' },
      });
      const opened = await (tx as any).studentEnrollment.create({
        data: {
          student_id: student.id,
          classroom_definition_id: params.toDefinitionId,
          academic_year_id: params.toYearId,
          start_date: actionDate,
          // Active straight away: results entry, fees and invoices only see active enrolments
          status: 'active',
          type: 'promotion',
        },
      });
      await (tx as any).placementEvent.create({
        data: {
          school_id: schoolId, student_id: student.id, action: 'PROMOTE',
          from_enrollment_id: from.id, to_enrollment_id: opened.id,
          from_class: from.classroom_definition.name, from_year: from.academic_year.name,
          to_class: toDefinition.name, to_year: toYear.name,
          effective_date: actionDate, note: params.narration ?? null, actor_id: adminUserId,
        },
      });
      return { promotedFrom: closed, promotedTo: opened };
    });
  }

  async promoteStudentWithOrdinalCheck(
    studentId: string,
    adminUserId: string,
    schoolId: string,
    params: {
      fromEnrollmentId: string;
      toYearId: string;
      toDefinitionId: string;
      actionDate?: Date;
      narration?: string;
    },
  ) {
    const student = await this.findOwned(studentId, adminUserId);
    if (student.school_id !== schoolId)
      throw new ForbiddenException('Student not accessible');

    // Fetch current enrollment and classroom definitions
    const fromEnrollment = await this.prisma.studentEnrollment.findUnique({
      where: { id: params.fromEnrollmentId },
      include: { classroom_definition: true, academic_year: true },
    });
    if (!fromEnrollment || fromEnrollment.student_id !== student.id)
      throw new BadRequestException('Invalid fromEnrollmentId');
    if (fromEnrollment.end_date)
      throw new BadRequestException('Enrollment already closed');

    const toDefinition = await this.prisma.classroomDefinition.findUnique({
      where: { id: params.toDefinitionId },
    });
    if (!toDefinition || toDefinition.school_id !== schoolId)
      throw new ForbiddenException('Target classroom definition not accessible');

    // The next class is the one that comes straight after in the school's class order, within the
    // same level (order numbers may have gaps, e.g. 10, 20, 30). Senior 4 ends O-Level, so it has no
    // next class even though Senior 5 comes after it: those students complete instead.
    // Streams share their class's order, so look at classes only; then the student goes into that
    // class, or into one of its streams when it has them
    const next = await this.nextClassInLevel(schoolId, fromEnrollment.classroom_definition);
    if (!next) {
      const from = fromEnrollment.classroom_definition;
      throw new BadRequestException(
        `${from.name} is the last class${from.level ? ` of ${from.level}` : ''}, so there is no class to promote to. Mark them as completed instead.`,
      );
    }
    const nextStreams = await this.prisma.classroomDefinition.findMany({
      where: { parent_id: next.id, is_archived: false },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    const allowed = nextStreams.length ? nextStreams : [next];
    if (!allowed.some((c) => c.id === toDefinition.id)) {
      throw new BadRequestException(
        nextStreams.length
          ? `Students in ${fromEnrollment.classroom_definition.name} are promoted into one of ${next.name}'s streams (${nextStreams.map((s) => s.name).join(', ')}).`
          : `Students in ${fromEnrollment.classroom_definition.name} are promoted to ${next.name}.`,
      );
    }

    // Delegate to main promotion logic
    return this.promoteStudent(studentId, adminUserId, schoolId, params);
  }

  async retainStudent(
    studentId: string,
    adminUserId: string,
    schoolId: string,
    params: {
      fromEnrollmentId: string;
      toYearId: string;
      toDefinitionId: string;
      actionDate?: Date;
      narration?: string;
      reason?: string;
    },
  ) {
    const student = await this.findOwned(studentId, adminUserId);
    if (student.school_id !== schoolId)
      throw new ForbiddenException('Student not accessible');
    const actionDate = params.actionDate ?? new Date();
    return this.prisma.$transaction(async (tx) => {
      const from = await (tx as any).studentEnrollment.findUnique({
        where: { id: params.fromEnrollmentId },
        include: { academic_year: true, classroom_definition: true },
      });
      if (!from || from.student_id !== student.id)
        throw new BadRequestException('Invalid fromEnrollmentId');
      if (from.end_date)
        throw new BadRequestException('Enrollment already closed');

      const toYear = await (tx as any).academicYear.findUnique({
        where: { id: params.toYearId },
      });
      if (!toYear || toYear.school_id !== schoolId)
        throw new ForbiddenException('Target academic year not accessible');

      const toDefinition = await (tx as any).classroomDefinition.findUnique({
        where: { id: params.toDefinitionId },
      });
      if (!toDefinition || toDefinition.school_id !== schoolId)
        throw new ForbiddenException(
          'Target classroom definition not accessible',
        );

      // Retention is also next academic year
      if (!(toYear.start_date > from.academic_year.start_date)) {
        throw new BadRequestException(
          'Target academic year must be in a later academic year',
        );
      }
      // Retaining means repeating the same class (a different class is a promotion or a move)
      if (params.toDefinitionId !== from.classroom_definition_id) {
        throw new BadRequestException(
          'A retained student repeats the same class. To move them to another class, promote them instead.',
        );
      }
      const overlap = await (tx as any).studentEnrollment.findFirst({
        where: {
          student_id: student.id,
          academic_year_id: params.toYearId,
          end_date: null,
        },
      });
      if (overlap)
        throw new BadRequestException(
          'Student already has an active enrollment in target academic year',
        );
      if (from.start_date && actionDate < from.start_date) {
        throw new BadRequestException(
          'Retention date cannot precede enrollment startDate',
        );
      }
      if (toYear.start_date && actionDate < toYear.start_date) {
        throw new BadRequestException(
          'Retention date must be within target academic year',
        );
      }
      if (toYear.end_date && actionDate > toYear.end_date) {
        throw new BadRequestException(
          'Retention date must be within target academic year',
        );
      }
      const closed = await (tx as any).studentEnrollment.update({
        where: { id: from.id },
        data: { end_date: actionDate, status: 'retained' },
      });
      const opened = await (tx as any).studentEnrollment.create({
        data: {
          student_id: student.id,
          classroom_definition_id: params.toDefinitionId,
          academic_year_id: params.toYearId,
          start_date: actionDate,
          status: 'active',
          type: 'retention',
        },
      });
      await (tx as any).placementEvent.create({
        data: {
          school_id: schoolId, student_id: student.id, action: 'RETAIN',
          from_enrollment_id: from.id, to_enrollment_id: opened.id,
          from_class: from.classroom_definition.name, from_year: from.academic_year.name,
          to_class: toDefinition.name, to_year: toYear.name,
          effective_date: actionDate, note: params.narration ?? params.reason ?? null, actor_id: adminUserId,
        },
      });
      return { retainedFrom: closed, retainedTo: opened };
    });
  }

  /**
   * The student finished the last class of a level (e.g. Senior 4 = O-Level, Senior 6 = A-Level):
   * closes the placement as completed. The student record itself is unchanged, so they can still
   * be enrolled into a later class (e.g. Senior 5) if they continue at the school.
   */
  /** A student's class moves, newest first, with who made them (for Student Details). */
  async placementHistory(studentId: string, adminUserId: string) {
    const student = await this.findOwned(studentId, adminUserId);
    const events = await this.prisma.placementEvent.findMany({
      where: { student_id: student.id },
      orderBy: { created_at: 'desc' },
      take: 50,
    });
    const actorIds = [...new Set(events.flatMap((e) => [e.actor_id, e.undone_by]).filter((x): x is string => !!x))];
    const users = actorIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, first_name: true, last_name: true } })
      : [];
    const nameOf = (id: string | null) => {
      const u = users.find((x) => x.id === id);
      return u ? `${u.first_name} ${u.last_name}` : null;
    };
    return events.map((e) => ({
      id: e.id,
      action: e.action,
      fromClass: e.from_class,
      fromYear: e.from_year,
      toClass: e.to_class,
      toYear: e.to_year,
      effectiveDate: e.effective_date,
      note: e.note,
      by: nameOf(e.actor_id),
      at: e.created_at,
      undoneAt: e.undone_at,
      undoneBy: nameOf(e.undone_by),
    }));
  }

  /** The next class after this one in the same level (null at the end of a level, e.g. Senior 4 / Senior 6). */
  private nextClassInLevel(schoolId: string, from: { ordinal: number; level: string | null }) {
    return this.prisma.classroomDefinition.findFirst({
      where: { school_id: schoolId, is_archived: false, parent_id: null, ordinal: { gt: from.ordinal }, level: from.level ?? null },
      orderBy: { ordinal: 'asc' },
    });
  }

  /**
   * One student finishes their level (e.g. Senior 4 = end of O-Level): only from the last class of a
   * level; anyone else is promoted or retained.
   */
  async completeStudent(
    studentId: string,
    adminUserId: string,
    schoolId: string,
    params: { fromEnrollmentId: string; actionDate?: Date },
  ) {
    const from = await this.prisma.studentEnrollment.findUnique({
      where: { id: params.fromEnrollmentId },
      include: { classroom_definition: true },
    });
    if (!from || from.student_id !== studentId) throw new BadRequestException('Invalid fromEnrollmentId');
    const next = await this.nextClassInLevel(schoolId, from.classroom_definition);
    if (next) {
      throw new BadRequestException(
        `${from.classroom_definition.name} isn't the last class${from.classroom_definition.level ? ` of ${from.classroom_definition.level}` : ''}: promote them to ${next.name} instead.`,
      );
    }
    return this.completeEnrollment(studentId, adminUserId, schoolId, params);
  }

  async completeEnrollment(
    studentId: string,
    adminUserId: string,
    schoolId: string,
    params: { fromEnrollmentId: string; actionDate?: Date },
  ) {
    const student = await this.findOwned(studentId, adminUserId);
    if (student.school_id !== schoolId) throw new ForbiddenException('Student not accessible');
    const from = await this.prisma.studentEnrollment.findUnique({
      where: { id: params.fromEnrollmentId },
      include: { academic_year: true, classroom_definition: true },
    });
    if (!from || from.student_id !== student.id) throw new BadRequestException('Invalid fromEnrollmentId');
    if (from.end_date) throw new BadRequestException('Enrollment already closed');
    const actionDate = params.actionDate ?? new Date();
    if (from.start_date && actionDate < from.start_date) {
      throw new BadRequestException('Completion date cannot be before the student joined the class');
    }
    const completed = await this.prisma.$transaction(async (tx) => {
      const closed = await tx.studentEnrollment.update({
        where: { id: from.id },
        data: { end_date: actionDate, status: 'completed' },
      });
      await tx.placementEvent.create({
        data: {
          school_id: schoolId, student_id: student.id, action: 'COMPLETE',
          from_enrollment_id: from.id, from_class: from.classroom_definition.name, from_year: from.academic_year.name,
          effective_date: actionDate, actor_id: adminUserId,
        },
      });
      return closed;
    });
    return { completed };
  }

  async getEnrollmentHistory(
    studentId: string,
    adminUserId: string,
    schoolId: string,
    options: { yearId?: string; includeInactive?: boolean },
  ) {
    const student = await this.findOwned(studentId, adminUserId);
    if (student.school_id !== schoolId)
      throw new ForbiddenException('Student not accessible');
    const where: any = { student_id: studentId };
    if (options?.yearId) {
      where.academic_year_id = options.yearId;
    }
    if (!options?.includeInactive) {
      where.OR = [{ end_date: null }, { status: 'active' }];
    }
    return this.prisma.studentEnrollment.findMany({
      where,
      include: {
        classroom_definition: {
          select: { id: true, name: true, level: true, is_archived: true },
        },
        academic_year: {
          select: {
            id: true,
            name: true,
            start_date: true,
            end_date: true,
            school_id: true,
          },
        },
      },
      orderBy: [{ start_date: 'asc' }],
    });
  }

  async getEnrolledStudentsByClassroom(
    schoolId: string,
    academicYearId: string,
    adminUserId: string,
    classroomDefinitionId: string,
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    // Verify academic year belongs to school
    const academicYear = await this.prisma.academicYear.findUnique({
      where: { id: academicYearId },
    });
    if (!academicYear) {
      throw new NotFoundException('Academic year not found');
    }
    if (academicYear.school_id !== schoolId) {
      throw new ForbiddenException(
        'Academic year does not belong to this school',
      );
    }

    const classroom = await this.prisma.classroomDefinition.findUnique({
      where: { id: classroomDefinitionId },
      select: { id: true, name: true, level: true, is_archived: true, school_id: true },
    });
    if (!classroom || classroom.school_id !== schoolId) throw new NotFoundException('Class not found');

    // Everyone in this class that year
    const enrollments = await this.prisma.studentEnrollment.findMany({
      where: {
        academic_year_id: academicYearId,
        classroom_definition_id: classroomDefinitionId,
        // Everyone who was in the class that year, including those since promoted,
        // repeating, or who completed it (each comes with their outcome below)
        ...IN_CLASS_THAT_YEAR,
        student: { deleted_at: null },
      },
      include: {
        student: {
          select: {
            id: true,
            student_no: true,
            reg_no: true,
            first_name: true,
            last_name: true,
            email: true,
            phone: true,
            gender: true,
            date_of_birth: true,
            status: true,
            avatar_url: true,
          },
        },
        classroom_definition: {
          select: { id: true, name: true, level: true, is_archived: true },
        },
      },
      orderBy: [
        {
          classroom_definition: {
            name: 'asc',
          },
        },
        {
          student: {
            first_name: 'asc',
          },
        },
      ],
    });

    // What happened to students who've left the class (from the placement history, ignoring undone moves)
    const moved = enrollments.filter((e) => e.status !== 'active').map((e) => e.id);
    const events = moved.length
      ? await this.prisma.placementEvent.findMany({
          where: { from_enrollment_id: { in: moved }, undone_at: null },
          select: { from_enrollment_id: true, to_class: true, to_year: true },
        })
      : [];
    // Moves made before the history existed: use the student's next placement (the later year's class)
    const unrecorded = enrollments.filter((e) => (e.status === 'promoted' || e.status === 'retained') && !events.some((x) => x.from_enrollment_id === e.id));
    const nextPlacements = unrecorded.length
      ? await this.prisma.studentEnrollment.findMany({
          where: {
            student_id: { in: unrecorded.map((e) => e.student_id) },
            deleted_at: null,
            type: { in: ['promotion', 'retention'] },
            academic_year: { start_date: { gt: academicYear.start_date } },
          },
          select: { student_id: true, classroom_definition: { select: { name: true } }, academic_year: { select: { name: true, start_date: true } } },
          orderBy: { academic_year: { start_date: 'asc' } },
        })
      : [];
    const outcomeOf = (e: (typeof enrollments)[number]) => {
      const ev = events.find((x) => x.from_enrollment_id === e.id);
      const next = ev ? null : nextPlacements.find((n) => n.student_id === e.student_id);
      return {
        /** active = still in the class; promoted / retained / completed = left it at the end of the year */
        status: e.status,
        endDate: e.end_date,
        toClass: ev?.to_class ?? next?.classroom_definition.name ?? null,
        toYear: ev?.to_year ?? next?.academic_year.name ?? null,
      };
    };

    const students = enrollments.map((enrollment) => ({
      enrollmentId: enrollment.id,
      startDate: enrollment.start_date,
      outcome: outcomeOf(enrollment),
      student: {
        id: enrollment.student.id,
        studentNo: enrollment.student.student_no,
        regNo: enrollment.student.reg_no,
        firstName: enrollment.student.first_name,
        lastName: enrollment.student.last_name,
        email: enrollment.student.email,
        phone: enrollment.student.phone,
        gender: enrollment.student.gender,
        dateOfBirth: enrollment.student.date_of_birth,
        status: enrollment.student.status,
        avatarUrl: enrollment.student.avatar_url,
      },
    }));

    return {
      academicYear: {
        id: academicYear.id,
        name: academicYear.name,
        startDate: academicYear.start_date,
        endDate: academicYear.end_date,
      },
      classroomDefinition: {
        id: classroom.id,
        name: classroom.name,
        level: classroom.level,
        isArchived: classroom.is_archived,
      },
      studentCount: students.length,
      students,
    };
  }

  async getByIdentity(
    identity: string,
    schoolId: string,
    user: AuthenticatedUser,
  ) {
    await this.assertIsAdminOfSchool(schoolId, user.id);

    const student = await this.prisma.student.findFirst({
      where: {
        school_id: schoolId,
        OR: [{ student_no: identity }, { reg_no: identity }],
      },
    });
    if (!student) throw new NotFoundException('Student not found');

    // Fetch guardians via join table
    const studentGuardians = await this.prisma.studentGuardian.findMany({
      where: { student_id: student.id },
      select: { guardian_id: true, relation: true, is_primary: true },
    });
    const guardianIds = studentGuardians.map((sg) => sg.guardian_id);
    const guardians: Array<{
      relation: string | null;
      is_primary: boolean | null;
      email: string | null;
      phone: string | null;
      id: string;
      school_id: string;
      created_at: Date;
      first_name: string;
      last_name: string;
      updated_at: Date;
    }> = [];
    if (guardianIds.length > 0) {
      const guardianRecords = await this.prisma.guardian.findMany({
        where: { id: { in: guardianIds } },
      });
      // Attach relation and is_primary to each guardian using push
      guardianRecords.forEach((g) => {
        const sg = studentGuardians.find((sg) => sg.guardian_id === g.id);

        if (sg) guardians.push({ ...g, relation: sg.relation, is_primary: sg.is_primary });
      });
    }
    (student as any).guardians = guardians;
    (student as any).current_enrollment = await this.currentEnrollment(student.id);
    return student;
  }

  /**
   * The class the student is in now: their active enrollment in the academic year running
   * today, or else in the most recent year. Null if they aren't enrolled anywhere.
   */
  private async currentEnrollment(studentId: string, now = new Date()) {
    const enrollments = await this.prisma.studentEnrollment.findMany({
      where: { student_id: studentId, deleted_at: null, status: 'active' },
      select: {
        id: true,
        start_date: true,
        type: true,
        classroom_definition: { select: { id: true, name: true, level: true } },
        academic_year: { select: { id: true, name: true, start_date: true, end_date: true, status: true } },
      },
      orderBy: [{ academic_year: { start_date: 'desc' } }, { start_date: 'desc' }],
    });
    const current =
      enrollments.find((e) => e.academic_year.start_date <= now && now <= e.academic_year.end_date) ?? enrollments[0];
    if (current) return { ...current, status: 'active' as const };
    // Not in a class now: say whether their last class was completed (e.g. Senior 4 = O-Level) or they left
    const completed = await this.prisma.studentEnrollment.findFirst({
      where: { student_id: studentId, deleted_at: null, status: { in: ['completed', 'withdrawn'] } },
      select: {
        id: true,
        start_date: true,
        end_date: true,
        type: true,
        status: true,
        reason: true,
        classroom_definition: { select: { id: true, name: true, level: true } },
        academic_year: { select: { id: true, name: true, start_date: true, end_date: true, status: true } },
      },
      orderBy: { end_date: 'desc' },
    });
    if (!completed) return null;
    return completed.status === 'withdrawn'
      ? { ...completed, status: 'left' as const, leftReason: completed.reason }
      : { ...completed, status: 'completed' as const };
  }

  async findByIdentity(schoolId: string, identity: string, userId: string) {
    await this.assertIsAdminOfSchool(schoolId, userId);

    const student = await this.prisma.student.findFirst({
      where: {
        school_id: schoolId,
        OR: [{ student_no: identity }, { reg_no: identity }],
      },
    });
    if (!student) throw new NotFoundException('Student not found');

    return student;
  }
}
