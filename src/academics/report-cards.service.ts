import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolsService } from '../schools/schools.service';
import { StudentsService } from '../students/students.service';
import { AcademicsService } from './academics.service';
import { IN_CLASS_THAT_YEAR, attendedFilter } from './enrollment-scope';
import { loadYearTerm } from './year-terms';
import { headRemark, teacherRemark } from './report-remarks';
import { division, gradeRemark, gradingKey, letterGrade } from './grading-scale';
import { describePosition, positionOf, studentAverage, subjectFinalScore, type Position, type ScoredGrade } from './report-ranking';

@Injectable()
export class ReportCardsService {
  constructor(
    private readonly schoolsService: SchoolsService,
    private readonly academicsService: AcademicsService,
    private readonly studentsService: StudentsService,
    private readonly prisma: PrismaService,
  ) { }

  async getReportCardByIdentity(
    schoolId: string,
    userId: string,
    yearId: string,
    termId: string,
    identity: string,
  ) {
    // Fetch school info using the schoolId
    const school = await this.schoolsService.findOne(schoolId);
    if (!school) {
      throw new NotFoundException('School not found');
    }

    // Fetch the academic year
    const year = await this.academicsService.getYear(yearId, userId);
    if (year.school_id !== schoolId) {
      throw new NotFoundException('Year does not belong to the specified school');
    }

    // Find the term in the year's terms
    const term = year.terms.find(t => t.id === termId);
    if (!term) {
      throw new NotFoundException('Term not found in the specified year');
    }

    // Fetch the student
    const student = await this.studentsService.findByIdentity(schoolId, identity, userId);
    if (!student) {
      throw new NotFoundException('Student not found');
    }

    // Fetch the student's enrollment for the year
    const enrollment = await this.prisma.studentEnrollment.findFirst({
      where: {
        student_id: student.id,
        academic_year_id: yearId,
        deleted_at: null,
      },
      include: {
        classroom_definition: true,
      },
    });
    if (!enrollment) {
      throw new NotFoundException('Student not enrolled in the specified year');
    }

    // Class and stream shown separately ("Senior 2" / "East"), and where the student stands in each
    const placement = await this.placementFor(enrollment, yearId, termId);

    // Format dates
    const startDate = new Date(year.start_date).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const endDate = new Date(year.end_date).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const dates = `${startDate} – ${endDate}`;

    // Fetch actual subjects data for this student
    const subjectsData = await this.fetchStudentSubjectsWithGrades(
      student.id,
      enrollment.classroom_definition_id,
      yearId,
      termId,
    );

    // Calculate summary statistics
    const summary = this.calculateSummary(subjectsData);

    // Map to the structure expected by the frontend
    return {
      school: {
        name: school.name,
        contact: `${school.address} | Tel: ${school.phone} | ${school.email}`,
        motto: school.motto,
        logoUrl: school.logo_url ?? null,
      },
      term: {
        name: term.name,
        year: year.name,
        dates: dates,
      },
      student: {
        name: `${student.first_name} ${student.last_name}`,
        photoUrl: student.avatar_url ?? null,
        regNo: student.reg_no || identity,
        class: placement.className,
        stream: placement.stream ?? '—',
      },
      subjects: subjectsData,
      summary: {
        ...summary,
        rank: placement.classPosition?.position ?? summary.rank,
        /** "2nd of 8": position in their stream (only when the class has streams) */
        streamPosition: placement.stream ? describePosition(placement.streamPosition) : undefined,
        /** "5th of 15": position in the whole class (all its streams) */
        classPosition: describePosition(placement.classPosition),
        streamName: placement.stream ?? undefined,
        className: placement.className,
      },
      // Not recorded in Atom yet: left empty rather than made up (the card hides these sections)
      attendance: undefined,
      conduct: '',
      activities: '',
      comments: {
        teacher: teacherRemark(subjectsData.length ? summary.average : null),
        head: headRemark({
          average: subjectsData.length ? summary.average : null,
          // Promotion is only decided at the end of the year (the last term)
          isFinalTerm: year.terms[year.terms.length - 1]?.id === termId,
          status: enrollment.status,
          className: enrollment.classroom_definition.name,
          level: enrollment.classroom_definition.level,
          nextClassName: enrollment.status === 'promoted' ? await this.nextClassName(student.id, year.start_date) : null,
        }),
      },
      // Built from the same scale as the grades on this card
      grading: gradingKey(),
    };
  }

  /**
   * Return the classroom definition level for a student enrollment (e.g. 'O-Level'|'A-Level')
   */
  async getEnrollmentLevelByIdentity(
    schoolId: string,
    userId: string,
    yearId: string,
    identity: string,
  ): Promise<string> {
    // Fetch the student (reuse existing helper/service)
    const student = await this.studentsService.findByIdentity(schoolId, identity, userId);
    if (!student) {
      throw new NotFoundException('Student not found');
    }

    // Fetch enrollment for the year and include classroom definition
    const enrollment = await this.prisma.studentEnrollment.findFirst({
      where: {
        student_id: student.id,
        academic_year_id: yearId,
        deleted_at: null,
      },
      include: { classroom_definition: true },
    });

    if (!enrollment || !enrollment.classroom_definition) {
      throw new NotFoundException('Student not enrolled in the specified year');
    }

    return enrollment.classroom_definition.level || 'O-Level';
    // return 'A-Level'; // For testing purposes, we can hardcode this to 'A-Level' to trigger the new report card format
  }

  /**
   * Fetch all subjects with student grades for a specific classroom, year, and term
   */
  private async fetchStudentSubjectsWithGrades(
    studentId: string,
    classroomDefinitionId: string,
    yearId: string,
    termId: string,
  ) {
    // Get all assessments for this classroom, year, and term
    const assessments = await this.prisma.assessment.findMany({
      where: {
        classroom_definition_id: classroomDefinitionId,
        academic_year_id: yearId,
        term_template_item_id: termId,
      },
      include: {
        component: {
          include: {
            subject: true,
          },
        },
      },
    });

    if (!assessments || assessments.length === 0) {
      return [];
    }

    // Group assessments by subject
    const subjectMap = new Map<string, any>();
    for (const assessment of assessments) {
      const subjectId = assessment.component.subject.id;
      if (!subjectMap.has(subjectId)) {
        subjectMap.set(subjectId, {
          subject: assessment.component.subject,
          assessments: [],
        });
      }
      subjectMap.get(subjectId).assessments.push(assessment);
    }

    // For each subject, fetch student grades and build components + calculate weighted average
    const subjects: any[] = [];
    for (const [subjectId, data] of subjectMap) {
      const subjectGrades = await this.prisma.grade.findMany({
        where: {
          student_id: studentId,
          subject_id: subjectId,
          assessment: {
            academic_year_id: yearId,
            term_template_item_id: termId,
          },
        },
        include: {
          assessment: {
            include: {
              component: true, // include component so we can use its name / weight
            },
          },
        },
      });

      if (subjectGrades.length > 0) {
        // Build components array from individual grade records
        const components = subjectGrades.map(g => {
          const assessment = g.assessment || ({} as any);
          const component = assessment.component || ({} as any);
          const rawScore = Number(g.score);
          const pct = Number(g.percentage);
          const value = assessment.type === 'CAT' ? rawScore : (Number.isFinite(pct) ? pct : rawScore);
          const weight = Number(assessment.weight) || undefined;
          const compScore = Number.isFinite(value) ? value : undefined;
          const compGrade = typeof compScore === 'number' ? this.calculateLetterGrade(compScore) : undefined;

          return {
            name: component.name || `Assessment ${assessment.id}`,
            score: compScore,
            grade: compGrade,
            credits: weight,
            remarks: g.remarks || '',
          };
        });

        const assessments = subjectGrades
          .map(g => {
            const assessment = g.assessment || ({} as any);
            const type = assessment.type;
            const rawScore = Number(g.score);
            const pct = Number(g.percentage);
            const chosen = type === 'CAT' ? rawScore : (Number.isFinite(pct) ? pct : rawScore);
            const maxScore = Number(assessment.max_score ?? 100);
            return {
              type,
              score: Number.isFinite(chosen) ? Math.round(chosen * 10) / 10 : undefined,
              max_score: Number.isFinite(maxScore) ? Math.round(maxScore * 10) / 10 : undefined,
            };
          })
          .filter((a) => a.type && typeof a.score === 'number');

        const cat = assessments.find((a) => a.type === 'CAT')?.score;
        const mot = assessments.find((a) => a.type === 'MIDTERM')?.score;
        const eot = assessments.find((a) => a.type === 'END_OF_TERM')?.score;
        const motEot = typeof mot === 'number' && typeof eot === 'number'
          ? Math.round(((mot + eot) / 2) * 10) / 10
          : mot ?? eot;

        // CAT + mean of MOT/EOT, else the weighted average: shared with the class positions
        const finalScore = subjectFinalScore(subjectGrades as ScoredGrade[]);

        // Determine total credits for the subject (sum of assessment weights if present, fallback to count)
        const totalCredits = subjectGrades.reduce((sum, g) => {
          const w = Number(g.assessment?.weight) || 0;
          return sum + w;
        }, 0) || subjectGrades.length;

        subjects.push({
          name: data.subject.name,
          // provide individual component entries
          components,
          assessments,
          cat,
          mot,
          eot,
          motEot,
          score: finalScore,
          grade: this.calculateLetterGrade(finalScore),
          credits: totalCredits,
          remarks: this.getRemarkForScore(finalScore),
        });
      }
    }

    return subjects;
  }

  /**
   * Who gets a report card for a class that year: everyone who attended it (a class with streams
   * covers all its streams, or just one stream when named), in stream then name order.
   */
  async classReportCardStudents(schoolId: string, userId: string, yearId: string, definitionId: string, stream?: string) {
    const admin = await this.prisma.schoolAdmin.findUnique({ where: { school_id_user_id: { school_id: schoolId, user_id: userId } } });
    if (!admin) throw new ForbiddenException('Insufficient permissions for this school');
    const klass = await this.prisma.classroomDefinition.findUnique({ where: { id: definitionId } });
    if (!klass || klass.school_id !== schoolId) throw new NotFoundException('Class not found');
    const streams = await this.prisma.classroomDefinition.findMany({ where: { parent_id: klass.id }, select: { id: true, stream_name: true, name: true } });
    const chosen = stream ? streams.filter((st) => (st.stream_name ?? st.name) === stream) : streams;
    if (stream && !chosen.length) throw new NotFoundException(`${klass.name} has no stream called ${stream}`);
    const classIds = streams.length ? chosen.map((st) => st.id) : [klass.id];

    const enrollments = await this.prisma.studentEnrollment.findMany({
      where: { academic_year_id: yearId, classroom_definition_id: { in: classIds }, ...IN_CLASS_THAT_YEAR, student: { deleted_at: null } },
      select: {
        student: { select: { id: true, student_no: true, reg_no: true, first_name: true, last_name: true } },
        classroom_definition: { select: { name: true, stream_name: true, level: true } },
      },
    });
    const students = enrollments
      .map((e) => ({
        identity: e.student.student_no || e.student.reg_no || '',
        name: `${e.student.first_name} ${e.student.last_name}`,
        sortKey: `${e.classroom_definition.stream_name ?? ''}|${e.student.last_name}|${e.student.first_name}`.toLowerCase(),
        level: e.classroom_definition.level ?? klass.level,
      }))
      .filter((st) => st.identity)
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    return { className: stream ? `${klass.name} ${stream}` : klass.name, students };
  }

  /** The class a promoted student moved into: their placement in the next year. */
  private async nextClassName(studentId: string, yearStart: Date): Promise<string | null> {
    const next = await this.prisma.studentEnrollment.findFirst({
      where: { student_id: studentId, deleted_at: null, academic_year: { start_date: { gt: yearStart } } },
      orderBy: { academic_year: { start_date: 'asc' } },
      select: { classroom_definition: { select: { name: true } } },
    });
    return next?.classroom_definition.name ?? null;
  }

  /**
   * The student's class and stream, and their position in each, for one term. A class split into
   * streams ranks across all its streams; each stream also ranks on its own. Averages are worked
   * out exactly as on the card (mean of subject scores).
   */
  private async placementFor(
    enrollment: { student_id: string; classroom_definition_id: string; classroom_definition: { id: string; name: string; parent_id: string | null; stream_name: string | null } },
    yearId: string,
    termId: string,
  ): Promise<{ className: string; stream: string | null; streamPosition: Position | null; classPosition: Position | null }> {
    const own = enrollment.classroom_definition;
    const parent = own.parent_id
      ? await this.prisma.classroomDefinition.findUnique({ where: { id: own.parent_id }, select: { id: true, name: true } })
      : null;
    const classIds = parent
      ? (await this.prisma.classroomDefinition.findMany({ where: { parent_id: parent.id }, select: { id: true } })).map((c) => c.id)
      : [own.id];

    const classmates = await this.prisma.studentEnrollment.findMany({
      // Positions are among classmates who were in the class during this term
      where: { academic_year_id: yearId, classroom_definition_id: { in: classIds }, ...attendedFilter(await loadYearTerm(this.prisma, yearId, termId)) },
      select: { student_id: true, classroom_definition_id: true },
    });
    const grades = await this.prisma.grade.findMany({
      where: {
        student_id: { in: classmates.map((c) => c.student_id) },
        assessment: { academic_year_id: yearId, term_template_item_id: termId, classroom_definition_id: { in: classIds } },
      },
      select: { student_id: true, subject_id: true, score: true, percentage: true, assessment: { select: { type: true, weight: true } } },
    });
    const byStudent = new Map<string, Map<string, ScoredGrade[]>>();
    for (const g of grades) {
      const subjects = byStudent.get(g.student_id) ?? new Map<string, ScoredGrade[]>();
      subjects.set(g.subject_id, [...(subjects.get(g.subject_id) ?? []), g]);
      byStudent.set(g.student_id, subjects);
    }
    const averageOf = (id: string) => studentAverage(byStudent.get(id) ?? new Map());
    const classAvgs = new Map(classmates.map((c) => [c.student_id, averageOf(c.student_id)] as const));
    const streamAvgs = new Map(
      classmates.filter((c) => c.classroom_definition_id === own.id).map((c) => [c.student_id, averageOf(c.student_id)] as const),
    );

    return {
      className: parent?.name ?? own.name,
      stream: parent ? (own.stream_name ?? own.name) : null,
      streamPosition: parent ? positionOf(streamAvgs, enrollment.student_id) : null,
      classPosition: positionOf(classAvgs, enrollment.student_id),
    };
  }

  /**
   * Calculate weighted average from grades
   */
  private calculateWeightedAverage(grades: any[]) {
    let totalScore = 0;
    let totalWeight = 0;

    for (const grade of grades) {
      const percentage = Number(grade.percentage) || 0;
      const weight = Number(grade.assessment.weight) || 0;
      totalScore += percentage * weight;
      totalWeight += weight;
    }

    return { weightedScore: totalScore, totalWeight };
  }

  /**
   * Calculate letter grade from percentage
   */
  private calculateLetterGrade(percentage: number): string {
    return letterGrade(percentage);
  }

  /**
   * Get remark based on score
   */
  private getRemarkForScore(score: number): string {
    return gradeRemark(score);
  }

  /**
   * Calculate summary statistics from subjects data
   */
  private calculateSummary(subjectsData: any[]) {
    if (subjectsData.length === 0) {
      return {
        totalMarks: 0,
        totalCredits: 0,
        average: 0,
        gpa: 0,
        division: 'N/A',
        rank: 0,
      };
    }

    const totalMarks = subjectsData.reduce((sum, s) => sum + s.score, 0);
    const average = totalMarks / subjectsData.length;
    const totalCredits = subjectsData.reduce((sum, s) => sum + s.credits, 0);

    // Calculate GPA (assuming 4-point scale: A+ = 4.0, A = 3.9, etc.)
    const gpaValue = subjectsData.reduce((sum, s) => {
      const gradePoints = {
        'A+': 4.0,
        'A': 3.9,
        'B+': 3.7,
        'B': 3.5,
        'C': 3.0,
        'D': 2.0,
        'F': 0.0,
      };
      return sum + (gradePoints[s.grade] || 0);
    }, 0) / subjectsData.length;

    // Determine division based on average
    const divisionLabel = division(average);

    return {
      totalMarks: Math.round(totalMarks * 100) / 100,
      totalCredits,
      average: Math.round(average * 100) / 100,
      gpa: Math.round(gpaValue * 100) / 100,
      division: divisionLabel,
      rank: 'N/A', // Rank calculation requires comparing with all classmates
    };
  }
}
