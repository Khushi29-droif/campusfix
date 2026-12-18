pipeline {
    agent any

    options {
        skipDefaultCheckout()
        disableConcurrentBuilds()
        timeout(time: 30, unit: 'MINUTES')
    }

    triggers {
        pollSCM('* * * * *')
    }

    environment {
        // REPLACE the value with your exact lowercase Docker Hub username/repository.
        IMAGE_REPO = 'Khushi29-droif/campusfix'
    }

    stages {
        stage('Checkout') {
            steps {
                checkout scm
                script {
                    if (env.IMAGE_REPO == 'yourdockerhubusername/campusfix') {
                        error('Set IMAGE_REPO in Jenkinsfile to your Docker Hub repository.')
                    }
                    env.APP_VERSION = bat(script: '@git rev-parse --short=12 HEAD', returnStdout: true).trim()
                    env.IMAGE_TAG = "${env.IMAGE_REPO}:${env.APP_VERSION}-${env.BUILD_NUMBER}"
                }
                echo "Building ${env.IMAGE_TAG}"
                bat 'docker version'
            }
        }

        stage('Automated Tests') {
            steps {
                bat 'docker build --target test -t campusfix-test:%BUILD_NUMBER% .'
                bat 'docker run --rm campusfix-test:%BUILD_NUMBER%'
            }
        }

        stage('Build Image') {
            steps {
                bat 'docker build --target runtime --build-arg APP_VERSION=%APP_VERSION% -t %IMAGE_TAG% .'
            }
        }

        stage('Smoke Test') {
            steps {
                powershell '& ./scripts/release.ps1 -Mode Smoke'
            }
        }

        
stage('Push to Docker Hub') {
    steps {
        withCredentials([
            usernamePassword(
                credentialsId: 'dockerhub-credentials',
                usernameVariable: 'DOCKER_USER',
                passwordVariable: 'DOCKER_TOKEN'
            )
        ]) {
            bat '''
                @echo off

                echo Logging in to Docker Hub...
                echo %DOCKER_TOKEN%| docker login -u "%DOCKER_USER%" --password-stdin
                if errorlevel 1 exit /b 1

                echo Pushing Docker image...
                docker push "%IMAGE_TAG%"
                if errorlevel 1 exit /b 1

                echo Docker image pushed successfully.
            '''
        }
    }
}

        stage('Deploy & Verify') {
            steps {
                powershell '& ./scripts/release.ps1 -Mode Deploy'
            }
        }
    }

    post {
        always {
            script {
                // Capture the pipeline result before attempting Slack delivery.
                def result = currentBuild.currentResult
                withEnv(["CAMPUSFIX_RESULT=${result}"]) {
                    catchError(buildResult: 'UNSTABLE', stageResult: 'FAILURE') {
                        withCredentials([string(credentialsId: 'slack-webhook', variable: 'SLACK_WEBHOOK')]) {
                            powershell '''
                                $ErrorActionPreference = 'Stop'
                                $version = $env:APP_VERSION
                                if (-not $version) { $version = 'unknown' }
                                $body = @{
                                    text = "CampusFix | $env:CAMPUSFIX_RESULT | Build #$env:BUILD_NUMBER | Version: $version | $env:BUILD_URL"
                                } | ConvertTo-Json -Compress
                                try {
                                    Invoke-RestMethod -Uri $env:SLACK_WEBHOOK -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 15 | Out-Null
                                    Write-Host 'Slack notification sent.'
                                } catch {
                                    throw 'Slack notification failed. Check the credential and network connection.'
                                }
                            '''
                        }
                    }
                }
                // Test images are disposable. The tagged runtime image is retained for traceability.
                bat returnStatus: true, script: '@docker image rm campusfix-test:%BUILD_NUMBER%'
            }
        }
    }
}
