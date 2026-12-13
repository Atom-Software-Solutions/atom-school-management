import { Injectable } from '@nestjs/common';
import * as React from 'react';
import { renderToString } from 'react-dom/server';
import { printPagesToPdf } from './pdf-print';
import ReportCard, { ReportCardConfig, ReportCardData } from './report-card.component';

@Injectable()
export class PdfGenerationService {
  /** One report card as HTML (for printing alone or with the rest of the class). */
  renderReportCardHtml(data: ReportCardData, config?: Partial<ReportCardConfig>): string {
    const defaultConfig: ReportCardConfig = {
      showCredits: false,
      useGPA: true,
      showRank: false,
      showAttendance: false,
      showConduct: false,
      showActivities: false,
      ...config,
    };
    return renderToString(React.createElement(ReportCard, { data, config: defaultConfig }));
  }

  /**
   * Generate a PDF report card by rendering the React component and converting to PDF
   */
  async generateReportCardPDF(data: ReportCardData, config?: Partial<ReportCardConfig>): Promise<Buffer> {
    return printPagesToPdf([this.renderReportCardHtml(data, config)]);
  }
}
