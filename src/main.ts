import { corsOriginCheck } from './common/cors-config';
import { swaggerEnabled } from './common/swagger-config';
import { ErrorReporterService } from './common/errors/error-reporter.service';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as bcrypt from 'bcrypt';
import { existsSync } from 'fs';
import { join } from 'path';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { PrismaExceptionFilter } from './common/filters/prisma-exception.filter';
import { PrismaService } from './prisma/prisma.service';

async function ensureSuperAdmin(prisma: PrismaService) {
  // Check if SUPER_ADMIN exists
  const superAdmin = await prisma.user.findFirst({
    where: { role: 'SUPER_ADMIN' },
  });

  if (superAdmin) {
    console.log('✅ SUPER_ADMIN user already exists');
    return;
  }

  // Get environment variables for SUPER_ADMIN
  const email = process.env.SUPER_ADMIN_EMAIL;
  const password = process.env.SUPER_ADMIN_PASSWORD;
  const firstName = process.env.SUPER_ADMIN_FIRST_NAME || 'Super';
  const lastName = process.env.SUPER_ADMIN_LAST_NAME || 'Admin';
  const phone = process.env.SUPER_ADMIN_PHONE || null;

  // Validate required environment variables
  if (!email || !password) {
    console.warn(
      '⚠️  SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD are required to create super admin',
    );
    console.warn(
      '   Skipping SUPER_ADMIN creation. Please set these in your .env file.',
    );
    return;
  }

  // Hash the password
  const hashedPassword = await bcrypt.hash(password, 10);

  // Create the SUPER_ADMIN user
  try {
    const createdUser = await prisma.user.create({
      data: {
        email,
        password_hash: hashedPassword,
        first_name: firstName,
        last_name: lastName,
        role: 'SUPER_ADMIN',
        phone,
        is_active: true,
        email_verified: true, // Super admin doesn't need email verification
      },
    });

    console.log(
      `✅ SUPER_ADMIN user created successfully: ${createdUser.email}`,
    );
  } catch (error) {
    console.error('❌ Failed to create SUPER_ADMIN user:', error);
    throw error;
  }
}

async function bootstrap() {
  // Refuse to start with an unsafe CORS setup in production (before anything else runs)
  corsOriginCheck();

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.set('trust proxy', 1); // or true

  // Public files (e.g. the Atom logo for emails) at /static/<file>. public/ sits at the project
  // root: one level up from src/ (Vercel, ts-node) or two from dist/src/ (built).
  const publicDir = [join(__dirname, '..', 'public'), join(__dirname, '..', '..', 'public')].find((d) => existsSync(d));
  if (publicDir) app.useStaticAssets(publicDir, { prefix: '/static/', maxAge: '7d' });

  // Get PrismaService to initialize SUPER_ADMIN
  const prismaService = app.get(PrismaService);

  // Ensure PrismaService is connected before checking for SUPER_ADMIN
  await prismaService.$connect();
  await ensureSuperAdmin(prismaService);

  // Enable global exception filters (Prisma-specific first, then general HTTP formatter)
  // Unexpected errors are reported to support and shown to users only as a reference
  const errorReporter = app.get(ErrorReporterService);
  app.useGlobalFilters(new PrismaExceptionFilter(errorReporter), new HttpExceptionFilter(errorReporter));

  // Enable global validation
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      stopAtFirstError: false, // Collect all validation errors instead of stopping at the first one
      exceptionFactory: (validationErrors = []) => {
        const out: Array<{ field: string | null; message: string }> = [];

        function recurse(node: any, parentPath?: string) {
          if (!node) return;

          // If node has a 'property' field (ValidationError from class-validator)
          if (node.property && node.constraints) {
            const fieldPath = parentPath
              ? `${parentPath}.${node.property}`
              : node.property;
            Object.values(node.constraints).forEach((m: any) => {
              out.push({ field: fieldPath, message: String(m) });
            });
          }

          // Recurse into children
          if (Array.isArray(node.children) && node.children.length > 0) {
            const newPath =
              parentPath && node.property
                ? `${parentPath}.${node.property}`
                : node.property || parentPath;
            node.children.forEach((child: any) => recurse(child, newPath));
          }
        }

        validationErrors.forEach((err: any) => recurse(err));

        const messages = out.map((o) => o.message);
        return new BadRequestException({ message: messages, errors: out });
      },
    }),
  );

  // CORS: only the listed frontends in production (see common/cors-config.ts). A disallowed origin
  // gets no CORS headers, so the browser blocks it, rather than a 500 from a thrown error.
  const corsAllowed = corsOriginCheck();
  app.enableCors({
    credentials: true,
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) =>
      callback(null, corsAllowed(origin)),
  });

  // Set global API prefix
  app.setGlobalPrefix('api');

  // API docs at /api: off in production unless SWAGGER_ENABLED=true (common/swagger-config.ts)
  if (swaggerEnabled()) setUpSwagger(app);

  await app.listen(process.env.PORT ?? 3000);
}

function setUpSwagger(app: NestExpressApplication) {
  const config = new DocumentBuilder()
    .setTitle('Atom School Management API')
    .setDescription('API documentation for Atom School Management System')
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'JWT',
        description: 'Enter JWT token',
        in: 'header',
      },
      'JWT-auth', // This name here is important for matching up with @ApiBearerAuth() in your controller!
    )
    .addTag('auth', 'Authentication endpoints')
    .addTag('schools', 'School management endpoints')
    .addTag('users', 'User management endpoints')
    .addTag('students', 'Student management endpoints')
    .addTag('classrooms', 'Classroom management endpoints')
    .addTag('academics', 'Academic management endpoints')
    .addTag('email', 'Email service endpoints')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, document, {
    swaggerOptions: {
      persistAuthorization: true, // This will persist the JWT token in the browser
    },
  });
}

bootstrap().catch((err) => {
  console.error('Error starting server 1:', err);
  if (err.stack) console.error('Stack trace:', err.stack);
  // Optionally, log to a file or external service here
  process.exit(1);
});
