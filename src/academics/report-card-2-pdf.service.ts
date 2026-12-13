import { Injectable } from '@nestjs/common';
import * as React from 'react';
import { renderToString } from 'react-dom/server';
import { printPagesToPdf } from './pdf-print';
import ReportCard2, { ReportCardConfig, ReportCardData } from './report-card-2.component';

@Injectable()
export class ReportCard2PdfService {
    /** One A-Level report card as HTML (for printing alone or with the rest of the class). */
    renderReportCard2Html(data: ReportCardData, config?: Partial<ReportCardConfig>): string {
        const defaultConfig: ReportCardConfig = {
            showCredits: false,
            useGPA: false,
            showRank: false,
            showAttendance: false,
            showConduct: false,
            showActivities: false,
            ...config,
        };
        return renderToString(React.createElement(ReportCard2, { data, config: defaultConfig }));
    }

    async generateReportCard2PDF(data: ReportCardData, config?: Partial<ReportCardConfig>): Promise<Buffer> {
        return printPagesToPdf([this.renderReportCard2Html(data, config)]);
    }
}
