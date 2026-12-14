import { Limits } from '../common/throttle';
import { requestOrigin } from './request-origin';
import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  UseGuards,
  Get,
  Request,
  Query,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request as ExpressRequest, Response } from 'express';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';
import { ProfileResponseDto } from './dto/profile-response.dto';
import type { AcceptanceMeta } from '../legal/legal.service';

/** Who accepted terms, and from where: kept with the acceptance as evidence. */
const acceptanceMeta = (req: ExpressRequest): AcceptanceMeta => ({
  ip: req.ip ?? null,
  userAgent: req.headers['user-agent'] ?? null,
});

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) { }

  @Limits.accountEmail()
  @Post('register')
  @ApiOperation({ summary: 'Register a new user' })
  @ApiResponse({
    status: 201,
    description: 'User registered successfully',
    schema: {
      example: {
        access_token: 'jwt-token-here',
        refresh_token: 'refresh-token-here',
        user: {
          id: 'user-uuid',
          email: 'user@example.com',
          firstName: 'John',
          lastName: 'Doe',
          role: 'SCHOOL_ADMIN',
          phone: '1234567890',
          emailVerified: false,
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Bad request - combined validation errors',
    schema: {
      example: {
        statusCode: 400,
        message: [
          'Email must be a valid email address',
          'Password must be at least 8 characters long',
          'First name is required',
          'Last name is required',
        ],
        error: 'Bad Request',
      },
    },
  })
  @ApiResponse({ status: 409, description: 'User already exists' })
  async register(@Body() registerDto: RegisterDto, @Request() req: ExpressRequest) {
    return this.authService.register(registerDto, acceptanceMeta(req));
  }

  @Limits.signIn()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login with email and password' })
  @ApiResponse({
    status: 200,
    description: 'Login successful',
    schema: {
      example: {
        access_token: 'jwt-token-here',
        refresh_token: 'refresh-token-here',
        user: {
          id: 'user-uuid',
          email: 'user@example.com',
          role: 'SCHOOL_ADMIN',
          first_name: 'John',
          last_name: 'Doe',
        },
      },
    },
  })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  async login(@Request() req, @Body() loginDto: LoginDto) {
    // IP, browser and approximate location (Vercel's visitor headers) for the activity view
    const { ipAddress, userAgent, location } = requestOrigin(req);
    return this.authService.login(loginDto, ipAddress, userAgent, location);
  }

  @UseGuards(JwtAuthGuard)
  @Get('profile')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Get current user profile' })
  @ApiResponse({
    status: 200,
    description: 'User profile retrieved successfully',
    schema: {
      example: {
        id: 'user-uuid',
        email: 'user@example.com',
        firstName: 'John',
        lastName: 'Doe',
        role: 'SCHOOL_ADMIN',
        phone: '1234567890',
        isActive: true,
        lastLogin: '2024-01-01T00:00:00.000Z',
        createdAt: '2024-01-01T00:00:00.000Z',
        updatedAt: '2024-01-01T00:00:00.000Z',
      },
    },
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getProfile(
    @Request() req: AuthenticatedRequest,
  ): Promise<ProfileResponseDto> {
    const user = req.user;
    if (!user) {
      throw new Error('User not authenticated');
    }
    let memberships;
    if (user.role === 'SUPER_ADMIN') {
      memberships = await this.authService.getAllMemberships();
    } else {
      memberships = await this.authService.getUserMemberships(user.id);
    }
    return {
      id: user.id,
      email: user.email,
      emailVerified: user.email_verified,
      firstName: user.first_name,
      lastName: user.last_name,
      role: user.role,
      phone: user.phone,
      isActive: user.is_active,
      approvalStatus: (user.approval_status ?? 'APPROVED') as ProfileResponseDto['approvalStatus'],
      lastLogin: user.last_login,
      createdAt: user.created_at,
      updatedAt: user.updated_at,
      memberships,
    } as ProfileResponseDto;
  }

  @UseGuards(JwtAuthGuard)
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Logout current user' })
  @ApiResponse({
    status: 200,
    description: 'Logged out successfully',
    schema: {
      example: {
        message: 'Logged out successfully',
      },
    },
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async logout(@Request() req: any) {
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.substring(7)
      : undefined;
    if (token) {
      const decoded: any = this.authService['jwtService'].decode(token);
      await this.authService.revokeSessionByJti(decoded?.jti);
    }
    return { message: 'Logged out successfully' };
  }

  @Get('verify-email')
  @ApiOperation({ summary: 'Verify email address using verification token' })
  @ApiQuery({
    name: 'token',
    required: true,
    description: 'Email verification token',
    example: 'verification-token-here',
  })
  async verifyEmail(@Query('token') token: string, @Res() res: Response) {
    const result = await this.authService.verifyEmail(token);

    const baseUrl = (process.env.FRONTEND_URL ?? '').replace(/\/+$/, '');

    switch (result.status) {
      case 'success':
        return res.redirect(`${baseUrl}/verify-email?status=success`);

      case 'already_verified':
        return res.redirect(`${baseUrl}/verify-email?status=already_verified`);

      default:
        return res.redirect(`${baseUrl}/verify-email?status=invalid`);
    }
  }

  @Limits.refresh()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh access token using refresh token' })
  @ApiResponse({
    status: 200,
    description: 'Token refreshed successfully',
    schema: {
      example: {
        access_token: 'new-jwt-token-here',
        refresh_token: 'new-refresh-token-here',
      },
    },
  })
  @ApiResponse({ status: 401, description: 'Invalid or expired refresh token' })
  async refresh(@Body() refreshTokenDto: RefreshTokenDto) {
    return this.authService.refreshToken(refreshTokenDto);
  }

  @Limits.accountEmail()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request password reset' })
  @ApiResponse({
    status: 200,
    description: 'Password reset email sent (if account exists)',
    schema: {
      example: {
        message:
          'If an account with that email exists, a password reset link has been sent.',
      },
    },
  })
  async forgotPassword(@Body() forgotPasswordDto: ForgotPasswordDto) {
    return this.authService.forgotPassword(forgotPasswordDto);
  }

  @Limits.signIn()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset password with token' })
  @ApiResponse({
    status: 200,
    description: 'Password reset successfully',
    schema: {
      example: {
        message: 'Password has been reset successfully',
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Invalid or expired reset token' })
  async resetPassword(@Body() resetPasswordDto: ResetPasswordDto, @Request() req: ExpressRequest) {
    return this.authService.resetPassword(resetPasswordDto, acceptanceMeta(req));
  }

  @UseGuards(JwtAuthGuard)
  @Limits.signIn()
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Change password for the logged-in user' })
  @ApiResponse({
    status: 200,
    description: 'Password changed successfully',
    schema: {
      example: {
        message: 'Password has been changed successfully. You have been signed out on all other devices.',
        access_token: 'new-jwt-token-here',
        refresh_token: 'new-refresh-token-here',
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Current password incorrect, or new password same as current',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async changePassword(
    @Request() req: AuthenticatedRequest,
    @Body() changePasswordDto: ChangePasswordDto,
  ) {
    if (!req.user) {
      throw new UnauthorizedException('User not authenticated');
    }
    return this.authService.changePassword(
      req.user.id,
      changePasswordDto,
      this.authService.currentSignIn(req.headers['authorization']),
    );
  }

  @Limits.verificationEmail()
  @Post('resend-verification/by-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resend the verification link to an address that cannot sign in yet' })
  @ApiResponse({ status: 200, description: 'Same answer whether or not the account exists' })
  async resendVerificationByEmail(@Body() dto: ForgotPasswordDto) {
    return this.authService.resendVerificationEmailByAddress(dto.email);
  }

  @UseGuards(JwtAuthGuard)
  @Limits.verificationEmail()
  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Resend email verification link to current user' })
  @ApiResponse({
    status: 200,
    description: 'Verification email sent successfully',
    schema: {
      example: {
        message: 'Verification email has been sent',
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Email is already verified' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'User not found' })
  async resendVerification(@Request() req: AuthenticatedRequest) {
    const user = req.user;
    if (!user) {
      throw new Error('User not authenticated');
    }
    return this.authService.resendVerificationEmail(user.id);
  }
}

// On the profile endpoint if the role of the user is 'SUPER_ADMIN', the array memberships should be an array of all the institutions we have.